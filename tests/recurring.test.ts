import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { get, run } from '../server/db.ts'
import { deliverPending, inQuietHours, runJobs, scheduleForUser } from '../server/jobs.ts'
import type { Bootstrap } from '../src/lib/api-types.ts'
import { addDays, todayIn } from '../src/lib/dates.ts'
import { detectRecurring, nextDueDate } from '../src/lib/recurring.ts'
import type { HistoryTransaction } from '../src/lib/recurring.ts'
import { client, setup, signIn } from './helpers.ts'

test('recurring dates keep their anchor day across short months', () => {
  assert.equal(nextDueDate('2026-01-31', 'monthly', 31), '2026-02-28')
  assert.equal(nextDueDate('2026-02-28', 'monthly', 31), '2026-03-31')
  assert.equal(nextDueDate('2026-12-30', 'weekly', 30), '2027-01-06')
  assert.equal(nextDueDate('2024-02-29', 'yearly', 29), '2025-02-28')
})

test('recurring detection needs three months of similar amounts', () => {
  const t = (occurred_on: string, amount_poisha: number, merchant = 'Link3 Internet'): HistoryTransaction =>
    ({ kind: 'expense', amount_poisha, occurred_on, category_id: 'net', account_id: 'a', merchant })
  const found = detectRecurring([t('2026-09-11', 120000), t('2026-10-12', 120000), t('2026-11-10', 125000), t('2026-11-20', 500, 'Tea')], '2026-12-04')
  assert.equal(found.length, 1)
  assert.equal(found[0].amountPoisha, 120000)
  assert.equal(found[0].dayOfMonth, 11)
  assert.equal(found[0].nextDueOn, '2026-12-11')
  // Amounts that vary by more than 10% are not suggested.
  assert.equal(detectRecurring([t('2026-09-11', 100000), t('2026-10-11', 150000), t('2026-11-11', 100000)], '2026-12-04').length, 0)
  // Dismissed suggestions stay hidden.
  assert.equal(detectRecurring([t('2026-09-11', 1), t('2026-10-11', 1), t('2026-11-11', 1)], '2026-12-04', new Set([found[0].key])).length, 0)
})

test('confirming a due recurring entry twice records it once and advances the rule', async () => {
  const { app, db, ownerId } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const housing = boot.categories.find(category => category.name === 'Housing')!
  const rule = (await api<{ rule: { id: string; nextDueOn: string } }>('POST', '/api/recurring', {
    name: 'Rent', kind: 'expense', amountPoisha: 2200000, accountId: boot.accounts[0].id, categoryId: housing.id, frequency: 'monthly', nextDueOn: boot.today, remindDaysBefore: 3,
  })).body.rule
  const listed = (await api<{ due: { ruleId: string }[] }>('GET', '/api/recurring')).body
  assert.equal(listed.due[0].ruleId, rule.id)
  const first = await api<{ rule: { nextDueOn: string } }>('POST', `/api/recurring/${rule.id}/confirm`, { dueOn: rule.nextDueOn })
  const second = await api('POST', `/api/recurring/${rule.id}/confirm`, { dueOn: rule.nextDueOn })
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?', ownerId)!.count, 1)
  assert.ok(first.body.rule.nextDueOn > rule.nextDueOn)
})

test('reminders are queued once per event, respect mutes and quiet hours, and are delivered once', async () => {
  const { app, db, ownerId, push } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const housing = boot.categories.find(category => category.name === 'Housing')!
  const food = boot.categories.find(category => category.name === 'Food')!
  // Midday today in Dhaka: the quiet-hours checks below must not depend on when the suite runs.
  const today = todayIn('Asia/Dhaka')
  const now = new Date(`${today}T12:00:00+06:00`)
  run(db, "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES (?, ?, 'https://push.example/1', 'k', 'a')", randomUUID(), ownerId)
  const rule = (await api<{ rule: { id: string } }>('POST', '/api/recurring', {
    name: 'Rent', kind: 'expense', amountPoisha: 2200000, accountId: boot.accounts[0].id, categoryId: housing.id, frequency: 'monthly', nextDueOn: addDays(today, 2), remindDaysBefore: 3,
  })).body.rule
  await api('PUT', '/api/budgets', { month: today.slice(0, 7), categoryId: food.id, amountPoisha: 10000 })
  await api('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 12000, occurredOn: today, accountId: boot.accounts[0].id, categoryId: food.id })

  const firstRun = await runJobs(db, push, now)
  assert.equal(firstRun.queued, 2, 'one bill reminder and one over-budget alert (the 80% alert is suppressed)')
  assert.equal(firstRun.sent, 2)
  const secondRun = await runJobs(db, push, now)
  assert.equal(secondRun.queued, 0)
  assert.equal(secondRun.sent, 0)
  assert.deepEqual(push.sent.sort(), [`bill:${rule.id}:${addDays(today, 2)}`, `budget:${food.id}:${today.slice(0, 7)}:100`].sort())

  // Muting a rule stops new reminders for it.
  await api('PATCH', `/api/recurring/${rule.id}`, { remindersMuted: true, nextDueOn: addDays(today, 1) })
  assert.equal(scheduleForUser(db, ownerId, now), 0)

  // Quiet hours hold delivery until they end.
  await api('PATCH', `/api/recurring/${rule.id}`, { remindersMuted: false })
  await api('PATCH', '/api/settings', { quietHoursStart: '00:00', quietHoursEnd: '23:59' })
  assert.equal(scheduleForUser(db, ownerId, now), 1)
  const quiet = await deliverPending(db, push, now)
  assert.equal(quiet.sent, 0)
  assert.equal(quiet.deferred, 1)
  await api('PATCH', '/api/settings', { quietHoursStart: null, quietHoursEnd: null })
  assert.equal((await deliverPending(db, push, now)).sent, 1)

  // Turning notifications off cancels anything still pending.
  await api('PATCH', '/api/settings', { notificationsEnabled: false })
  assert.equal(scheduleForUser(db, ownerId, now), 0)
})

test('quiet hours handle overnight windows', () => {
  assert.equal(inQuietHours('22:00', '07:00', 23 * 60), true)
  assert.equal(inQuietHours('22:00', '07:00', 6 * 60 + 59), true)
  assert.equal(inQuietHours('22:00', '07:00', 7 * 60), false)
  assert.equal(inQuietHours('13:00', '14:00', 13 * 60 + 30), true)
  assert.equal(inQuietHours(null, null, 0), false)
})
