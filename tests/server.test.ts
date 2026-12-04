import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { get, openDatabase, run } from '../server/db.ts'
import type { DB } from '../server/db.ts'
import { createUser } from '../server/auth.ts'
import { createBackup, restoreBackup, verifyDatabaseFile } from '../server/backup.ts'
import type { Bootstrap, TransactionResult } from '../src/lib/api-types.ts'
import { client, ORIGIN, PASSWORD, setup, signIn } from './helpers.ts'

test('sign-in sets an HttpOnly session; wrong passwords are throttled; sign-out ends it', async () => {
  const { app, db } = await setup()
  assert.equal((await app.inject({ method: 'GET', url: '/api/bootstrap' })).statusCode, 401)

  const { response, cookie } = await signIn(app)
  assert.equal(response.statusCode, 200)
  assert.match(String(response.headers['set-cookie']), /HttpOnly; SameSite=Lax/)
  const stored = get<{ token_hash: string }>(db, 'SELECT token_hash FROM sessions')!
  assert.notEqual(stored.token_hash, cookie.split('=')[1], 'only a hash of the token is stored')

  const api = client(app, cookie)
  assert.equal((await api('GET', '/api/session')).status, 200)
  assert.equal((await api('POST', '/api/auth/logout', {})).status, 200)
  assert.equal((await api('GET', '/api/session')).status, 401)

  for (let attempt = 0; attempt < 5; attempt++) assert.equal((await signIn(app, 'owner@example.test', 'wrong password')).response.statusCode, 401)
  assert.equal((await signIn(app)).response.statusCode, 429, 'the correct password is refused while throttled')
})

test('there is no public registration route', async () => {
  const { app } = await setup()
  for (const url of ['/api/auth/signup', '/api/auth/register', '/api/users']) {
    const response = await app.inject({ method: 'POST', url, headers: { origin: ORIGIN }, payload: { email: 'x@example.test', password: 'whatever12345' } })
    assert.ok([401, 404].includes(response.statusCode), url)
  }
})

test('writes from another origin are rejected', async () => {
  const { app } = await setup()
  const { cookie } = await signIn(app)
  const response = await app.inject({ method: 'POST', url: '/api/accounts', headers: { cookie, origin: 'https://evil.example' }, payload: { name: 'X', kind: 'bank' } })
  assert.equal(response.statusCode, 403)
  const missing = await app.inject({ method: 'POST', url: '/api/accounts', headers: { cookie }, payload: { name: 'X', kind: 'bank' } })
  assert.equal(missing.statusCode, 403)
})

test('a retried save with the same request id creates one transaction and returns the affected totals', async () => {
  const { app, db, ownerId } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const food = boot.categories.find(category => category.name === 'Food')!
  const account = boot.accounts[0]
  const entry = { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 25050, occurredOn: boot.today, accountId: account.id, categoryId: food.id }

  const first = await api<TransactionResult>('POST', '/api/transactions', entry)
  assert.equal(first.status, 201)
  const retry = await api<TransactionResult>('POST', '/api/transactions', entry)
  assert.equal(retry.status, 200)
  assert.equal(retry.body.replayed, true)
  assert.equal(retry.body.transaction.id, first.body.transaction.id)
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?', ownerId)!.count, 1)

  assert.equal(first.body.affected.months[0].spendingPoisha, 25050)
  assert.equal(first.body.affected.accounts[0].balancePoisha, -25050)
  assert.equal(first.body.affected.categoryMonths[0].spentPoisha, 25050)

  const reused = await api('POST', '/api/transactions', { ...entry, amountPoisha: 99 })
  assert.equal(reused.status, 409, 'a reused request id with different content is refused')

  const settings = (await api<Bootstrap>('GET', '/api/bootstrap')).body.settings
  assert.equal(settings.lastAccountId, account.id)
})

test('edits and deletes return totals for both the old and new month', async () => {
  const { app } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const food = boot.categories.find(category => category.name === 'Food')!
  const created = (await api<TransactionResult>('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 1000, occurredOn: '2026-11-30', accountId: boot.accounts[0].id, categoryId: food.id })).body
  const moved = await api<TransactionResult>('PATCH', `/api/transactions/${created.transaction.id}`, { occurredOn: '2026-12-01', amountPoisha: 1500 })
  assert.equal(moved.status, 200)
  const months = Object.fromEntries(moved.body.affected.months.map(month => [month.month, month.spendingPoisha]))
  assert.deepEqual(months, { '2026-11': 0, '2026-12': 1500 })
  const income = boot.categories.find(category => category.kind === 'income')!
  assert.equal((await api('PATCH', `/api/transactions/${created.transaction.id}`, { kind: 'income' })).status, 400, 'switching type needs a matching category')
  assert.equal((await api('PATCH', `/api/transactions/${created.transaction.id}`, { kind: 'income', categoryId: food.id })).status, 400)
  assert.equal((await api('PATCH', `/api/transactions/${created.transaction.id}`, { kind: 'income', categoryId: income.id })).status, 200)
  const deleted = await api<{ affected: TransactionResult['affected'] }>('DELETE', `/api/transactions/${created.transaction.id}`)
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.affected.months[0].incomePoisha, 0)
})

test('one user cannot read or change another user’s records', async () => {
  const { app, db } = await setup()
  await createUser(db, { email: 'other@example.test', password: PASSWORD })
  const owner = client(app, (await signIn(app)).cookie)
  const other = client(app, (await signIn(app, 'other@example.test')).cookie)
  const ownerBoot = (await owner<Bootstrap>('GET', '/api/bootstrap')).body
  const otherBoot = (await other<Bootstrap>('GET', '/api/bootstrap')).body
  const food = ownerBoot.categories.find(category => category.name === 'Food')!
  const saved = (await owner<TransactionResult>('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 500, occurredOn: ownerBoot.today, accountId: ownerBoot.accounts[0].id, categoryId: food.id })).body

  assert.equal((await other<{ transactions: unknown[] }>('GET', '/api/transactions')).body.transactions.length, 0)
  assert.equal((await other('PATCH', `/api/transactions/${saved.transaction.id}`, { amountPoisha: 1 })).status, 404)
  assert.equal((await other('DELETE', `/api/transactions/${saved.transaction.id}`)).status, 404)
  // Using the owner's account or category from the other session is refused.
  const otherFood = otherBoot.categories.find(category => category.name === 'Food')!
  assert.equal((await other('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 500, occurredOn: otherBoot.today, accountId: ownerBoot.accounts[0].id, categoryId: otherFood.id })).status, 400)
  assert.equal((await other('PUT', '/api/budgets', { month: '2026-12', categoryId: food.id, amountPoisha: 100 })).status, 400)
  assert.equal((await other('PATCH', `/api/accounts/${ownerBoot.accounts[0].id}`, { name: 'Mine' })).status, 404)
  assert.equal(get<{ amount_poisha: number }>(db, 'SELECT amount_poisha FROM transactions WHERE id = ?', saved.transaction.id)!.amount_poisha, 500)
})

test('budgets, insights and copy-previous use the selected month only', async () => {
  const { app } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const food = boot.categories.find(category => category.name === 'Food')!
  assert.equal((await api('PUT', '/api/budgets', { month: '2026-11', categoryId: food.id, amountPoisha: 500000 })).status, 200)
  await api('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 420000, occurredOn: '2026-11-15', accountId: boot.accounts[0].id, categoryId: food.id })
  const insights = (await api<{ totals: { spendingPoisha: number }; categoryMonths: { categoryId: string; spentPoisha: number; budgetPoisha: number }[]; daily: unknown[] }>('GET', '/api/insights?month=2026-11')).body
  assert.equal(insights.totals.spendingPoisha, 420000)
  assert.equal(insights.daily.length, 30)
  assert.deepEqual(insights.categoryMonths.find(row => row.categoryId === food.id), { month: '2026-11', categoryId: food.id, spentPoisha: 420000, budgetPoisha: 500000 })
  const copied = (await api<{ copied: number }>('POST', '/api/budgets/copy-previous', { month: '2026-12' })).body
  assert.equal(copied.copied, 1)
  assert.equal((await api('DELETE', `/api/budgets/2026-12/${food.id}`)).status, 200)
  assert.equal((await api('DELETE', `/api/budgets/2026-12/${food.id}`)).status, 404)
})

test('backup is verified and restore brings back the same records', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-backup-'))
  const dbPath = path.join(dir, 'live.sqlite')
  let db: DB = openDatabase(dbPath)
  const userId = await createUser(db, { email: 'owner@example.test', password: PASSWORD })
  const account = get<{ id: string }>(db, 'SELECT id FROM accounts WHERE user_id = ?', userId)!.id
  const category = get<{ id: string }>(db, "SELECT id FROM categories WHERE user_id = ? AND kind = 'expense'", userId)!.id
  run(db, "INSERT INTO transactions (id, user_id, account_id, category_id, kind, amount_poisha, occurred_on) VALUES (?, ?, ?, ?, 'expense', 777, '2026-12-01')", randomUUID(), userId, account, category)

  const { file, counts } = await createBackup(db, path.join(dir, 'backups'))
  assert.equal(counts.transactions, 1)
  assert.deepEqual(fs.readdirSync(path.join(dir, 'backups')), [path.basename(file)], 'a snapshot is one file, with no -wal or -shm beside it')
  run(db, 'DELETE FROM transactions')
  db.close()

  const restored = restoreBackup(file, dbPath)
  assert.ok(restored.previous && fs.existsSync(restored.previous))
  db = openDatabase(dbPath)
  assert.equal(get<{ amount_poisha: number }>(db, 'SELECT amount_poisha FROM transactions')!.amount_poisha, 777)
  assert.deepEqual(verifyDatabaseFile(dbPath), counts)
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})
