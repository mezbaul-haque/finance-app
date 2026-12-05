import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Account, Bootstrap } from '../src/lib/api-types.ts'
import { fundsBreakdown, restrictedUsablePoisha, spendablePoisha } from '../src/lib/accounts.ts'
import type { PurchaseEvaluation } from '../src/lib/purchase.ts'
import { client, setup, signIn } from './helpers.ts'

const account = (patch: Partial<Account>): Account => ({
  id: randomUUID(), name: 'A', kind: 'bank', openingBalancePoisha: 0, balancePoisha: 0, minimumBalancePoisha: 0,
  isRestricted: false, restrictionNote: null, isArchived: false,
  creditLimitPoisha: null, statementDay: null, paymentDueDay: null, minimumPaymentBps: null, minimumPaymentFloorPoisha: null, dueReminderDays: null, ...patch,
})

test('spendable is the balance above the minimum, never below zero', () => {
  assert.equal(spendablePoisha(account({ balancePoisha: 17_900, minimumBalancePoisha: 50_000 })), 0, '৳179 in an account with a ৳500 minimum is not spendable')
  assert.equal(spendablePoisha(account({ balancePoisha: 200_000, minimumBalancePoisha: 50_000 })), 150_000)
  assert.equal(spendablePoisha(account({ balancePoisha: 17_900 })), 17_900, 'no minimum: all of it')
  assert.equal(spendablePoisha(account({ balancePoisha: 90_000, isRestricted: true })), 0, 'restricted money is not general spending money')
  assert.equal(restrictedUsablePoisha(account({ balancePoisha: 90_000, isRestricted: true })), 90_000)
  assert.equal(spendablePoisha(account({ kind: 'credit_card', balancePoisha: -40_000 })), 0)
})

test('available funds leave out minimums and restricted balances, and subtract what is owed', () => {
  const dbbl = account({ balancePoisha: 17_900, minimumBalancePoisha: 50_000 })
  const brac = account({ balancePoisha: 300_000 })
  const points = account({ balancePoisha: 90_000, isRestricted: true })
  const card = account({ kind: 'credit_card', balancePoisha: -40_000 })
  const archived = account({ balancePoisha: 1_000_000, isArchived: true })
  const funds = fundsBreakdown([dbbl, brac, points, card, archived])
  assert.deepEqual(funds, {
    availablePoisha: 300_000 - 40_000, spendablePoisha: 300_000, owedPoisha: 40_000,
    heldByMinimumPoisha: 17_900, restrictedExcludedPoisha: 90_000, restrictedIncludedPoisha: 0,
  })
  const withPoints = fundsBreakdown([dbbl, brac, points, card], [points.id])
  assert.equal(withPoints.availablePoisha, 300_000 + 90_000 - 40_000)
  assert.equal(withPoints.restrictedIncludedPoisha, 90_000)
})

test('accounts save their minimum balance and restriction, and Decide counts only what is spendable', async () => {
  const { app } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const cash = (await api<Bootstrap>('GET', '/api/bootstrap')).body.accounts[0]
  await api('PATCH', `/api/accounts/${cash.id}`, { openingBalancePoisha: 100_000 })
  const dbbl = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'DBBL', kind: 'bank', openingBalancePoisha: 17_900, minimumBalancePoisha: 50_000 })).body.account
  assert.equal(dbbl.minimumBalancePoisha, 50_000)
  const points = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'EBL points', kind: 'other', openingBalancePoisha: 90_000, isRestricted: true, restrictionNote: ' Online shops ' })).body.account
  assert.equal(points.isRestricted, true)
  assert.equal(points.restrictionNote, 'Online shops')

  const evaluate = (body: object) => api<PurchaseEvaluation>('POST', '/api/purchases/evaluate', { pricePoisha: 50_000, ...body })
  const plain = (await evaluate({})).body.analysis
  assert.equal(plain.availableFundsPoisha, 100_000, 'only the cash is spendable')
  assert.ok(plain.gaps.some(gap => gap.text === '৳179 is held as minimum balances your banks require and isn’t counted.'))
  assert.ok(plain.gaps.some(gap => gap.text.startsWith('৳900 in restricted accounts')))
  const accepted = (await evaluate({ usableRestrictedAccountIds: [points.id] })).body.analysis
  assert.equal(accepted.availableFundsPoisha, 190_000)
  assert.equal((await evaluate({ usableRestrictedAccountIds: ['not-an-id'] })).status, 400)

  const renamed = (await api<{ account: Account }>('PATCH', `/api/accounts/${points.id}`, { name: 'EBL Rewards' })).body.account
  assert.equal(renamed.restrictionNote, 'Online shops', 'fields that aren’t sent are kept')
  const unrestricted = (await api<{ account: Account }>('PATCH', `/api/accounts/${points.id}`, { isRestricted: false })).body.account
  assert.equal(unrestricted.isRestricted, false)
  assert.equal(unrestricted.restrictionNote, null, 'the note goes with the restriction')
  assert.equal((await api('POST', '/api/accounts', { name: 'X', kind: 'bank', minimumBalancePoisha: -1 })).status, 400)
})
