import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { all, get } from '../server/db.ts'
import { createUser } from '../server/auth.ts'
import { deliverPending, scheduleForUser } from '../server/jobs.ts'
import type { PushSender } from '../server/push.ts'
import type { Bootstrap } from '../src/lib/api-types.ts'
import { client, ORIGIN, PASSWORD, setup, signIn } from './helpers.ts'

// Two people share one database. Nothing one of them does may read, change or
// reference the other's records. The owner from `setup` is A; B is a second user.

const SECRET = 'A-secret-note'
const SECRET_AMOUNT = 987_654

async function twoUsers() {
  const context = await setup()
  const otherId = await createUser(context.db, { email: 'other@example.test', password: PASSWORD, displayName: 'Other' })
  const a = client(context.app, (await signIn(context.app)).cookie)
  const b = client(context.app, (await signIn(context.app, 'other@example.test')).cookie)
  return { ...context, otherId, a, b }
}

type Api = Awaited<ReturnType<typeof twoUsers>>['a']

/** User A creates one of every kind of record and returns their ids. */
async function seedA(a: Api) {
  const boot = (await a<Bootstrap>('GET', '/api/bootstrap')).body
  const food = boot.categories.find(category => category.name === 'Food')!
  const cash = boot.accounts[0]
  const bank = (await a<{ account: { id: string } }>('POST', '/api/accounts', { name: 'A Bank', kind: 'bank', openingBalancePoisha: SECRET_AMOUNT })).body.account
  const category = (await a<{ category: { id: string } }>('POST', '/api/categories', { name: 'A Hobby', kind: 'expense' })).body.category
  const transaction = (await a<{ transaction: { id: string } }>('POST', '/api/transactions', {
    clientRequestId: randomUUID(), kind: 'expense', amountPoisha: SECRET_AMOUNT, occurredOn: boot.today, accountId: cash.id, categoryId: food.id, note: SECRET,
  })).body.transaction
  const transfer = (await a<{ transfer: { id: string } }>('POST', '/api/transfers', {
    clientRequestId: randomUUID(), fromAccountId: bank.id, toAccountId: cash.id, amountPoisha: 5000, occurredOn: boot.today, note: SECRET,
  })).body.transfer
  assert.equal((await a('PUT', '/api/budgets', { month: boot.today.slice(0, 7), categoryId: food.id, amountPoisha: SECRET_AMOUNT })).status, 200)
  const rule = (await a<{ rule: { id: string } }>('POST', '/api/recurring', {
    name: SECRET, kind: 'expense', amountPoisha: SECRET_AMOUNT, accountId: cash.id, categoryId: food.id, frequency: 'monthly', nextDueOn: boot.today, remindDaysBefore: 0,
  })).body.rule
  const goal = (await a<{ goals: { id: string }[] }>('POST', '/api/goals', { name: SECRET, targetPoisha: SECRET_AMOUNT, accountId: bank.id })).body.goals[0]
  const purchase = (await a<{ purchase: { id: string } }>('POST', '/api/purchases', { title: SECRET, pricePoisha: SECRET_AMOUNT })).body.purchase
  return { today: boot.today, month: boot.today.slice(0, 7), cash: cash.id, food: food.id, bank: bank.id, category: category.id, transaction: transaction.id, transfer: transfer.id, rule: rule.id, goal: goal.id, purchase: purchase.id }
}

const exportOf = async (api: Api) => {
  const { exportedAt: _ignored, ...rest } = (await api('GET', '/api/export')).body
  return rest
}

test('another user cannot read, change or delete records by id', async () => {
  const { a, b } = await twoUsers()
  const ids = await seedA(a)
  const before = await exportOf(a)

  const attempts: [string, string, unknown?][] = [
    ['PATCH', `/api/accounts/${ids.bank}`, { name: 'Taken' }],
    ['PATCH', `/api/categories/${ids.category}`, { name: 'Taken' }],
    ['PATCH', `/api/transactions/${ids.transaction}`, { amountPoisha: 1 }],
    ['DELETE', `/api/transactions/${ids.transaction}`],
    ['PATCH', `/api/transfers/${ids.transfer}`, { amountPoisha: 1 }],
    ['DELETE', `/api/transfers/${ids.transfer}`],
    ['DELETE', `/api/budgets/${ids.month}/${ids.food}`],
    ['PATCH', `/api/recurring/${ids.rule}`, { amountPoisha: 1 }],
    ['POST', `/api/recurring/${ids.rule}/confirm`, { dueOn: ids.today }],
    ['POST', `/api/recurring/${ids.rule}/skip`, { dueOn: ids.today }],
    ['DELETE', `/api/recurring/${ids.rule}`],
    ['PATCH', `/api/goals/${ids.goal}`, { targetPoisha: 1 }],
    ['DELETE', `/api/goals/${ids.goal}`],
    ['GET', `/api/purchases/${ids.purchase}/evaluation`],
    ['PATCH', `/api/purchases/${ids.purchase}`, { pricePoisha: 1 }],
    ['DELETE', `/api/purchases/${ids.purchase}`],
  ]
  for (const [method, url, payload] of attempts) {
    const response = await b(method as 'GET', url, payload)
    assert.equal(response.status, 404, `${method} ${url} should be 404 for another user, got ${response.status}`)
  }
  assert.deepEqual(await exportOf(a), before, "A's records are unchanged")
})

test("another user's lists, totals and export contain nothing of the first user's", async () => {
  const { a, b } = await twoUsers()
  const ids = await seedA(a)
  const leaks = (label: string, body: unknown) => {
    const text = JSON.stringify(body)
    assert.ok(!text.includes(SECRET), `${label} shows A's text`)
    assert.ok(!text.includes(String(SECRET_AMOUNT)), `${label} shows A's amount`)
    for (const [name, id] of Object.entries(ids)) {
      if (!['today', 'month', 'food', 'cash'].includes(name)) assert.ok(!text.includes(id), `${label} shows A's ${name}`)
    }
    // A's default Cash account and Food category have their own ids, never shared with B.
    assert.ok(!text.includes(ids.cash) && !text.includes(ids.food), `${label} shows A's default account or category`)
  }
  for (const url of ['/api/bootstrap', `/api/insights?month=${ids.month}`, '/api/export', '/api/transactions', '/api/transfers', '/api/recurring', '/api/goals', '/api/purchases', '/api/push']) {
    const response = await b('GET', url)
    assert.equal(response.status, 200, url)
    leaks(url, response.body)
  }
  // Filtering by A's ids finds nothing rather than A's rows.
  assert.deepEqual((await b<{ transactions: unknown[] }>('GET', `/api/transactions?accountId=${ids.cash}`)).body.transactions, [])
  assert.deepEqual((await b<{ transactions: unknown[] }>('GET', `/api/transactions?categoryId=${ids.food}`)).body.transactions, [])
  assert.deepEqual((await b<{ transfers: unknown[] }>('GET', `/api/transfers?accountId=${ids.bank}`)).body.transfers, [])
  // Purchase guidance counts only B's own money, even when asked to include A's account.
  const plain = (await b<{ analysis: { availableFundsPoisha: number } }>('POST', '/api/purchases/evaluate', { pricePoisha: 1000 })).body
  const sneaky = (await b<{ analysis: { availableFundsPoisha: number } }>('POST', '/api/purchases/evaluate', { pricePoisha: 1000, usableRestrictedAccountIds: [ids.bank, ids.cash] })).body
  assert.equal(sneaky.analysis.availableFundsPoisha, plain.analysis.availableFundsPoisha)
  leaks('purchase guidance', sneaky)
})

test("another user cannot write records that point at the first user's accounts or categories", async () => {
  const { a, b, db, otherId } = await twoUsers()
  const ids = await seedA(a)
  const own = (await b<Bootstrap>('GET', '/api/bootstrap')).body
  const ownCash = own.accounts[0].id
  const ownFood = own.categories.find(category => category.name === 'Food')!.id
  const entry = { kind: 'expense', amountPoisha: 100, occurredOn: ids.today }

  const writes: [string, string, unknown][] = [
    ['POST', '/api/transactions', { clientRequestId: randomUUID(), ...entry, accountId: ids.cash, categoryId: ownFood }],
    ['POST', '/api/transactions', { clientRequestId: randomUUID(), ...entry, accountId: ownCash, categoryId: ids.food }],
    ['POST', '/api/transfers', { clientRequestId: randomUUID(), fromAccountId: ownCash, toAccountId: ids.bank, amountPoisha: 100, occurredOn: ids.today }],
    ['POST', '/api/transfers', { clientRequestId: randomUUID(), fromAccountId: ids.bank, toAccountId: ownCash, amountPoisha: 100, occurredOn: ids.today }],
    ['PUT', '/api/budgets', { month: ids.month, categoryId: ids.food, amountPoisha: 100 }],
    ['POST', '/api/recurring', { name: 'X', kind: 'expense', amountPoisha: 100, accountId: ids.cash, categoryId: ownFood, frequency: 'monthly', nextDueOn: ids.today }],
    ['POST', '/api/recurring', { name: 'X', kind: 'expense', amountPoisha: 100, accountId: ownCash, categoryId: ids.food, frequency: 'monthly', nextDueOn: ids.today }],
    ['POST', '/api/goals', { name: 'X', targetPoisha: 100, accountId: ids.bank }],
  ]
  for (const [method, url, payload] of writes) {
    const response = await b(method as 'POST', url, payload)
    assert.equal(response.status, 400, `${method} ${url} with A's id should be refused, got ${response.status}`)
  }

  // Editing B's own records to point at A's ids is refused too.
  const mine = (await b<{ transaction: { id: string } }>('POST', '/api/transactions', { clientRequestId: randomUUID(), ...entry, accountId: ownCash, categoryId: ownFood })).body.transaction
  assert.equal((await b('PATCH', `/api/transactions/${mine.id}`, { accountId: ids.cash })).status, 400)
  assert.equal((await b('PATCH', `/api/transactions/${mine.id}`, { categoryId: ids.food })).status, 400)
  const ownBank = (await b<{ account: { id: string } }>('POST', '/api/accounts', { name: 'B Bank', kind: 'bank' })).body.account.id
  const myTransfer = (await b<{ transfer: { id: string } }>('POST', '/api/transfers', { clientRequestId: randomUUID(), fromAccountId: ownBank, toAccountId: ownCash, amountPoisha: 100, occurredOn: ids.today })).body.transfer
  assert.equal((await b('PATCH', `/api/transfers/${myTransfer.id}`, { toAccountId: ids.cash })).status, 400)
  const myRule = (await b<{ rule: { id: string } }>('POST', '/api/recurring', { name: 'Mine', kind: 'expense', amountPoisha: 100, frequency: 'monthly', nextDueOn: ids.today })).body.rule
  assert.equal((await b('PATCH', `/api/recurring/${myRule.id}`, { accountId: ids.cash })).status, 400)
  assert.equal((await b('POST', `/api/recurring/${myRule.id}/confirm`, { dueOn: ids.today, accountId: ids.cash, categoryId: ownFood })).status, 400)
  const myGoal = (await b<{ goals: { id: string }[] }>('POST', '/api/goals', { name: 'Mine', targetPoisha: 100 })).body.goals[0]
  assert.equal((await b('PATCH', `/api/goals/${myGoal.id}`, { accountId: ids.bank })).status, 400)

  // Nothing B saved refers to A's rows.
  const aAccounts = new Set([ids.cash, ids.bank])
  const aCategories = new Set([ids.food, ids.category])
  for (const row of all<{ account_id: string | null; category_id: string | null }>(db, 'SELECT account_id, category_id FROM transactions WHERE user_id = ?', otherId)) {
    assert.ok(!aAccounts.has(row.account_id ?? '') && !aCategories.has(row.category_id ?? ''))
  }
  for (const row of all<{ account_id: string | null; category_id: string | null }>(db, 'SELECT account_id, category_id FROM recurring_rules WHERE user_id = ?', otherId)) {
    assert.ok(!aAccounts.has(row.account_id ?? '') && !aCategories.has(row.category_id ?? ''))
  }
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM budgets WHERE user_id = ?', otherId)!.count, 0)
})

test("reminders go only to their own user's devices, and signing out forgets only your own device", async () => {
  const { a, b, db, ownerId, otherId } = await twoUsers()
  const ids = await seedA(a)
  const sentTo: { endpoint: string; title: string }[] = []
  const push: PushSender = { configured: true, publicKey: 'test-key', accepts: () => true, async send(target, message) { sentTo.push({ endpoint: target.endpoint, title: message.title }); return 'sent' } }
  const keys = { p256dh: 'key', auth: 'auth' }
  assert.equal((await a('POST', '/api/push/subscriptions', { endpoint: 'https://push.example/a-device', keys })).status, 200)
  assert.equal((await b('POST', '/api/push/subscriptions', { endpoint: 'https://push.example/b-device', keys })).status, 200)

  // Midday in Dhaka on A's "today", so quiet hours and the date can't shift.
  const now = new Date(`${ids.today}T06:00:00Z`)
  assert.ok(scheduleForUser(db, ownerId, now) > 0)
  scheduleForUser(db, otherId, now)
  await deliverPending(db, push, now)
  assert.ok(sentTo.length > 0)
  for (const sent of sentTo) {
    assert.equal(sent.endpoint, 'https://push.example/a-device', `"${sent.title}" went to another user's device`)
  }

  // B naming A's device on sign-out leaves A's subscription alone.
  assert.equal((await b('POST', '/api/auth/logout', { endpoint: 'https://push.example/a-device' })).status, 200)
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM push_subscriptions WHERE user_id = ?', ownerId)!.count, 1)
  // A signing out on their device removes it.
  assert.equal((await a('POST', '/api/auth/logout', { endpoint: 'https://push.example/a-device' })).status, 200)
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM push_subscriptions WHERE user_id = ?', ownerId)!.count, 0)
})

test('signing out still works without a body or a device', async () => {
  const { app } = await setup()
  const { cookie } = await signIn(app)
  const response = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie, origin: ORIGIN } })
  assert.equal(response.statusCode, 200)
})

test("deleting a user removes every one of their rows and leaves the other user's alone", async () => {
  const { a, b, db, ownerId, otherId } = await twoUsers()
  await seedA(a)
  const own = (await b<Bootstrap>('GET', '/api/bootstrap')).body
  await b('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 100, occurredOn: own.today, accountId: own.accounts[0].id, categoryId: own.categories.find(category => category.name === 'Food')!.id })
  await a('POST', '/api/push/subscriptions', { endpoint: 'https://push.example/a-device', keys: { p256dh: 'key', auth: 'auth' } })

  const tables = all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%user_id%'").map(row => row.name)
  assert.ok(tables.length >= 13, 'every user-owned table is checked')
  const count = (table: string, userId: string) => get<{ count: number }>(db, `SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, userId)!.count
  const otherBefore = Object.fromEntries(tables.map(table => [table, count(table, otherId)]))

  db.prepare('DELETE FROM users WHERE id = ?').run(ownerId)
  for (const table of tables) assert.equal(count(table, ownerId), 0, `${table} still has rows for the deleted user`)
  assert.deepEqual(Object.fromEntries(tables.map(table => [table, count(table, otherId)])), otherBefore)
})
