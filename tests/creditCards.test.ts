import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { all } from '../server/db.ts'
import { runJobs } from '../server/jobs.ts'
import type { AccountResult, Bootstrap, TransactionResult, TransferResult } from '../src/lib/api-types.ts'
import { lastStatementDate, minimumPayment, paymentDueDate, summarizeCard } from '../src/lib/creditCard.ts'
import type { CardTerms } from '../src/lib/creditCard.ts'
import { addDays } from '../src/lib/dates.ts'
import { client, setup, signIn } from './helpers.ts'

const terms = (patch: Partial<CardTerms> = {}): CardTerms => ({
  creditLimitPoisha: 10_000_000, statementDay: 10, paymentDueDay: 3, minimumPaymentBps: 500, minimumPaymentFloorPoisha: 50_000, dueReminderDays: 3, ...patch,
})

test('statement and due dates follow the card’s days, clamped to short months', () => {
  assert.equal(lastStatementDate('2026-12-15', 10), '2026-12-10')
  assert.equal(lastStatementDate('2026-12-10', 10), '2026-12-10', 'the statement day itself has closed')
  assert.equal(lastStatementDate('2026-12-05', 10), '2026-11-10')
  assert.equal(lastStatementDate('2027-02-28', 31), '2027-02-28', 'day 31 closes on the last day of February')
  assert.equal(lastStatementDate('2027-03-15', 31), '2027-02-28')
  assert.equal(paymentDueDate('2026-12-10', 3), '2027-01-03', 'a due day before the statement day falls next month')
  assert.equal(paymentDueDate('2026-12-10', 28), '2026-12-28')
  assert.equal(paymentDueDate('2027-01-31', 30), '2027-02-28')
})

test('the minimum payment is the larger of the share and the floor, never more than the statement', () => {
  assert.equal(minimumPayment(2_000_000, 500, 50_000), 100_000, '5% of ৳20,000 is ৳1,000')
  assert.equal(minimumPayment(400_000, 500, 50_000), 50_000, 'the ৳500 floor wins')
  assert.equal(minimumPayment(30_000, 500, 50_000), 30_000, 'capped at the statement')
  assert.equal(minimumPayment(30_000, null, null), null, 'no rule set')
})

test('a card summary shows credit left, the statement, payments since it and what is still due', () => {
  const base = { accountId: 'card', today: '2026-12-20', terms: terms() }
  const summary = summarizeCard({ ...base, balancePoisha: -3_000_000, balanceAtStatementPoisha: -2_000_000, paidSinceStatementPoisha: 150_000 })
  assert.equal(summary.owedPoisha, 3_000_000)
  assert.equal(summary.availableCreditPoisha, 7_000_000)
  assert.equal(summary.utilization, 0.3)
  assert.deepEqual(summary.statement, {
    closedOn: '2026-12-10', dueOn: '2027-01-03', daysUntilDue: 14, statementPoisha: 2_000_000, paidPoisha: 150_000,
    remainingPoisha: 1_850_000, minimumRemainingPoisha: 0, status: 'due',
  })
  assert.equal(summarizeCard({ ...base, balancePoisha: -100, balanceAtStatementPoisha: -2_000_000, paidSinceStatementPoisha: 2_000_000 }).statement?.status, 'paid')
  assert.equal(summarizeCard({ ...base, today: '2027-01-05', balancePoisha: -100, balanceAtStatementPoisha: -2_000_000 }).statement?.status, 'overdue')
  assert.equal(summarizeCard({ ...base, balancePoisha: 0, balanceAtStatementPoisha: 0 }).statement?.status, 'nothing_due')
  const bare = summarizeCard({ ...base, balancePoisha: -500, terms: terms({ creditLimitPoisha: null, statementDay: null }) })
  assert.equal(bare.availableCreditPoisha, null)
  assert.equal(bare.statement, null, 'no statement until both days are set')
})

test('cards: terms are saved, spending and payments update the statement, and a reminder is queued once', async () => {
  const { app, db, ownerId, push } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const today = boot.today
  const statementDay = Number(addDays(today, -5).slice(8))
  const closedOn = lastStatementDate(today, statementDay)
  const dueDay = Number(addDays(closedOn, 20).slice(8))

  const created = await api<AccountResult>('POST', '/api/accounts', {
    name: 'EBL Visa', kind: 'credit_card', openingBalancePoisha: 0, creditLimitPoisha: 10_000_000, statementDay, paymentDueDay: dueDay,
    minimumPaymentBps: 500, minimumPaymentFloorPoisha: 50_000, dueReminderDays: 30, minimumBalancePoisha: 999, isRestricted: true,
  })
  assert.equal(created.status, 201)
  const card = created.body.account
  assert.equal(card.minimumBalancePoisha, 0, 'a card has no minimum balance')
  assert.equal(card.isRestricted, false)
  assert.equal(created.body.cards[0].availableCreditPoisha, 10_000_000)

  const food = boot.categories.find(category => category.name === 'Food')!
  const spend = (amountPoisha: number, occurredOn: string) => api<TransactionResult>('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha, occurredOn, accountId: card.id, categoryId: food.id })
  await spend(2_000_000, closedOn)
  const later = await spend(300_000, today)
  assert.equal(later.body.affected.cards[0].owedPoisha, 2_300_000, 'a transaction on a card returns its figures')
  assert.equal(later.body.affected.cards[0].statement?.statementPoisha, today > closedOn ? 2_000_000 : 2_300_000)

  const cash = boot.accounts[0]
  const paid = await api<TransferResult>('POST', '/api/transfers', { clientRequestId: randomUUID(), fromAccountId: cash.id, toAccountId: card.id, amountPoisha: 500_000, occurredOn: today })
  const statement = paid.body.cards[0].statement!
  if (today > closedOn) {
    assert.equal(statement.paidPoisha, 500_000, 'a transfer into the card after the statement counts as a payment')
    assert.equal(statement.remainingPoisha, 1_500_000)
    assert.equal(statement.minimumRemainingPoisha, 0, 'the ৳1,000 minimum is covered')
  }

  await runJobs(db, push, new Date())
  await runJobs(db, push, new Date())
  const reminders = all<{ dedupe_key: string; title: string }>(db, "SELECT dedupe_key, title FROM notifications WHERE user_id = ? AND dedupe_key LIKE 'card:%'", ownerId)
  assert.equal(reminders.length, 1, 'one reminder per statement')
  assert.match(reminders[0].title, /^EBL Visa payment due/)

  const asBank = (await api<AccountResult>('PATCH', `/api/accounts/${card.id}`, { kind: 'bank' })).body
  assert.equal(asBank.account.creditLimitPoisha, null, 'card terms are cleared when it stops being a card')
  assert.deepEqual(asBank.cards, [])
  assert.equal((await api('PATCH', `/api/accounts/${card.id}`, { statementDay: 32 })).status, 400)
})
