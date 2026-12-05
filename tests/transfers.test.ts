import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { get } from '../server/db.ts'
import { createUser } from '../server/auth.ts'
import type { Account, Bootstrap, TransactionResult, TransferDeleteResult, TransferPage, TransferResult } from '../src/lib/api-types.ts'
import { client, PASSWORD, setup, signIn } from './helpers.ts'

async function withTwoAccounts() {
  const context = await setup()
  const api = client(context.app, (await signIn(context.app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const cash = boot.accounts[0]
  const bank = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'City Bank', kind: 'bank', openingBalancePoisha: 1_000_000 })).body.account
  return { ...context, api, boot, cash, bank }
}

const balance = (accounts: { id: string; balancePoisha: number }[], id: string) => accounts.find(account => account.id === id)?.balancePoisha

test('a transfer moves money between accounts without counting as income or spending', async () => {
  const { api, boot, cash, bank } = await withTwoAccounts()
  const food = boot.categories.find(category => category.name === 'Food')!
  await api<TransactionResult>('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 10_000, occurredOn: boot.today, accountId: cash.id, categoryId: food.id })

  const entry = { clientRequestId: randomUUID(), fromAccountId: bank.id, toAccountId: cash.id, amountPoisha: 300_000, occurredOn: boot.today, note: '  ATM  ' }
  const first = await api<TransferResult>('POST', '/api/transfers', entry)
  assert.equal(first.status, 201)
  assert.equal(first.body.transfer.note, 'ATM')
  assert.equal(balance(first.body.accounts, bank.id), 700_000)
  assert.equal(balance(first.body.accounts, cash.id), 290_000)

  const after = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  assert.equal(after.month.spendingPoisha, 10_000, 'a transfer is not spending')
  assert.equal(after.month.incomePoisha, 0, 'a transfer is not income')
  assert.equal(after.recentTransfers.length, 1)
  const total = (accounts: Account[]) => accounts.reduce((sum, account) => sum + account.balancePoisha, 0)
  assert.equal(total(after.accounts), 1_000_000 - 10_000, 'the total across accounts is unchanged by a transfer')
})

test('a retried transfer is saved once; a reused request id with different details is refused', async () => {
  const { api, db, ownerId, boot, cash, bank } = await withTwoAccounts()
  const entry = { clientRequestId: randomUUID(), fromAccountId: bank.id, toAccountId: cash.id, amountPoisha: 5_000, occurredOn: boot.today }
  const first = await api<TransferResult>('POST', '/api/transfers', entry)
  const retry = await api<TransferResult>('POST', '/api/transfers', entry)
  assert.equal(retry.status, 200)
  assert.equal(retry.body.replayed, true)
  assert.equal(retry.body.transfer.id, first.body.transfer.id)
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM transfers WHERE user_id = ?', ownerId)!.count, 1)
  assert.equal((await api('POST', '/api/transfers', { ...entry, amountPoisha: 6_000 })).status, 409)
})

test('transfers need two different, active accounts of your own', async () => {
  const { app, db, api, boot, cash, bank } = await withTwoAccounts()
  const base = { fromAccountId: bank.id, toAccountId: cash.id, amountPoisha: 100, occurredOn: boot.today }
  const post = (body: object) => api<{ error: string }>('POST', '/api/transfers', { clientRequestId: randomUUID(), ...base, ...body })
  assert.equal((await post({ toAccountId: bank.id })).body.error, 'same_account')
  assert.equal((await post({ amountPoisha: 0 })).status, 400)
  assert.equal((await post({ occurredOn: '2026-02-30' })).body.error, 'invalid_date')

  await createUser(db, { email: 'other@example.test', password: PASSWORD })
  const other = client(app, (await signIn(app, 'other@example.test')).cookie)
  const otherCash = (await other<Bootstrap>('GET', '/api/bootstrap')).body.accounts[0]
  assert.equal((await post({ toAccountId: otherCash.id })).body.error, 'invalid_account', 'another user’s account is refused')

  const saved = (await post({})).body as unknown as TransferResult
  assert.equal((await other<TransferPage>('GET', '/api/transfers')).body.transfers.length, 0, 'another user sees none of your transfers')
  assert.equal((await other('PATCH', `/api/transfers/${saved.transfer.id}`, { amountPoisha: 1 })).status, 404)
  assert.equal((await other('DELETE', `/api/transfers/${saved.transfer.id}`)).status, 404)

  await api('PATCH', `/api/accounts/${bank.id}`, { isArchived: true })
  assert.equal((await post({})).body.error, 'archived_account')
  const edited = await api<TransferResult>('PATCH', `/api/transfers/${saved.transfer.id}`, { amountPoisha: 250 })
  assert.equal(edited.status, 200, 'an existing transfer can still be edited after its account is archived')
})

test('editing and deleting a transfer return the balances of every account it touched', async () => {
  const { api, boot, cash, bank } = await withTwoAccounts()
  const wallet = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'bKash', kind: 'mobile_wallet' })).body.account
  const saved = (await api<TransferResult>('POST', '/api/transfers', { clientRequestId: randomUUID(), fromAccountId: bank.id, toAccountId: cash.id, amountPoisha: 2_000, occurredOn: boot.today })).body

  const moved = await api<TransferResult>('PATCH', `/api/transfers/${saved.transfer.id}`, { toAccountId: wallet.id, amountPoisha: 3_000 })
  assert.equal(moved.status, 200)
  assert.equal(balance(moved.body.accounts, cash.id), 0, 'the old destination is returned too')
  assert.equal(balance(moved.body.accounts, wallet.id), 3_000)
  assert.equal(balance(moved.body.accounts, bank.id), 997_000)
  assert.equal((await api('PATCH', `/api/transfers/${saved.transfer.id}`, { fromAccountId: wallet.id })).status, 400, 'an edit can’t make both sides the same')

  const deleted = await api<TransferDeleteResult>('DELETE', `/api/transfers/${saved.transfer.id}`)
  assert.equal(deleted.status, 200)
  assert.equal(balance(deleted.body.accounts, bank.id), 1_000_000)
  assert.equal(balance(deleted.body.accounts, wallet.id), 0)
  assert.equal((await api('DELETE', `/api/transfers/${saved.transfer.id}`)).status, 404)
})

test('the transfer list filters by month, by either account and by note, newest first, in pages', async () => {
  const { api, cash, bank } = await withTwoAccounts()
  const wallet = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'bKash', kind: 'mobile_wallet' })).body.account
  const add = (fromAccountId: string, toAccountId: string, occurredOn: string, note: string | null = null) =>
    api('POST', '/api/transfers', { clientRequestId: randomUUID(), fromAccountId, toAccountId, amountPoisha: 100, occurredOn, note })
  await add(bank.id, cash.id, '2026-11-20', 'ATM 100%')
  await add(cash.id, wallet.id, '2026-12-02', 'Cash in')
  await add(bank.id, wallet.id, '2026-12-03')

  const list = async (query: string) => (await api<TransferPage>('GET', `/api/transfers?${query}`)).body
  assert.deepEqual((await list('month=2026-12')).transfers.map(item => item.occurredOn), ['2026-12-03', '2026-12-02'])
  assert.equal((await list(`accountId=${cash.id}`)).transfers.length, 2, 'matches transfers into and out of the account')
  assert.equal((await list('q=100%25')).transfers.length, 1, 'search treats % literally')

  const first = await list('limit=2')
  assert.equal(first.transfers.length, 2)
  assert.ok(first.nextCursor)
  const second = await list(`limit=2&cursor=${first.nextCursor}`)
  assert.deepEqual(second.transfers.map(item => item.occurredOn), ['2026-11-20'])
  assert.equal(second.nextCursor, null)

  const exported = (await api<{ transfers: unknown[] }>('GET', '/api/export')).body
  assert.equal(exported.transfers.length, 3, 'the export includes transfers')
})

test('a backup taken before transfers existed still verifies', async () => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { openDatabase } = await import('../server/db.ts')
  const { verifyDatabaseFile } = await import('../server/backup.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-old-backup-'))
  const file = path.join(dir, 'old.sqlite')
  const db = openDatabase(file)
  db.exec("DROP TABLE transfers; DELETE FROM schema_migrations WHERE version = '0002_transfers.sql'; PRAGMA journal_mode = DELETE")
  db.close()
  const counts = verifyDatabaseFile(file)
  assert.equal(counts.transfers, undefined)
  assert.equal(counts.users, 0)
  fs.rmSync(dir, { recursive: true, force: true })
})
