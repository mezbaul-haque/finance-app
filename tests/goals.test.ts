import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createUser } from '../server/auth.ts'
import type { Account, Bootstrap } from '../src/lib/api-types.ts'
import { addDays, addMonths } from '../src/lib/dates.ts'
import type { GoalsResponse } from '../src/lib/goals.ts'
import { goalProgress } from '../src/lib/goals.ts'
import { client, PASSWORD, setup, signIn } from './helpers.ts'

const goal = { id: 'bike', targetPoisha: 25_000_000, targetDate: '2027-06-06' as string | null }

test('goal progress: what is left, the monthly amount for the date, and the pace at your average surplus', () => {
  const onTrack = goalProgress(goal, 5_000_000, '2026-12-06', 4_000_000)
  assert.equal(onTrack.remainingPoisha, 20_000_000)
  assert.equal(onTrack.share, 0.2)
  assert.equal(onTrack.monthsLeft, 6)
  assert.equal(onTrack.monthlyNeededPoisha, 3_333_334, 'rounded up so the target is met')
  assert.equal(onTrack.monthsAtAverage, 5)
  assert.equal(onTrack.estimatedDate, '2027-05-06')
  assert.equal(onTrack.pace, 'on_track')

  assert.equal(goalProgress(goal, 5_000_000, '2026-12-06', 1_000_000).pace, 'behind', '20 months at ৳10,000 a month is after June')
  assert.equal(goalProgress(goal, 5_000_000, '2026-12-06', -500_000).pace, 'unknown', 'no surplus, no estimate')
  assert.equal(goalProgress(goal, 30_000_000, '2026-12-06', null).pace, 'reached')
  assert.equal(goalProgress(goal, 30_000_000, '2026-12-06', null).share, 1)
  assert.equal(goalProgress(goal, 0, '2027-07-01', 4_000_000).pace, 'past_date')
  assert.equal(goalProgress({ ...goal, targetDate: null }, 0, '2026-12-06', 5_000_000).pace, 'no_date')
  assert.equal(goalProgress({ ...goal, targetDate: '2026-12-10' }, 0, '2026-12-06', null).monthsLeft, 1, 'a date this month still means one month')
})

test('goals: saved by hand or from a linked account, scoped to the owner, and checked', async () => {
  const { app, db } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const boot = (await api<Bootstrap>('GET', '/api/bootstrap')).body
  const savings = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'Savings', kind: 'bank', openingBalancePoisha: 3_050_000, minimumBalancePoisha: 50_000 })).body.account
  const card = (await api<{ account: Account }>('POST', '/api/accounts', { name: 'Visa', kind: 'credit_card' })).body.account

  const bike = await api<GoalsResponse>('POST', '/api/goals', { name: ' Bike ', targetPoisha: 25_000_000, targetDate: addMonths(boot.today, 6), savedPoisha: 1_000_000 })
  assert.equal(bike.status, 201)
  assert.equal(bike.body.goals[0].name, 'Bike')
  assert.equal(bike.body.progress[0].savedPoisha, 1_000_000)
  assert.equal(bike.body.progress[0].monthsLeft, 6)

  const id = bike.body.goals[0].id
  const linked = (await api<GoalsResponse>('PATCH', `/api/goals/${id}`, { accountId: savings.id })).body
  assert.equal(linked.progress[0].savedPoisha, 3_000_000, 'a linked account counts its spendable balance, above the minimum')

  // A month of history gives an average surplus to estimate from.
  const salary = boot.categories.find(category => category.name === 'Salary')!
  await api('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'income', amountPoisha: 4_000_000, occurredOn: addDays(`${boot.today.slice(0, 7)}-01`, -1), accountId: boot.accounts[0].id, categoryId: salary.id })
  const estimated = (await api<GoalsResponse>('GET', '/api/goals')).body
  assert.equal(estimated.progress[0].averageNetPoisha, 4_000_000)
  assert.equal(estimated.progress[0].monthsAtAverage, 6)
  assert.equal(estimated.monthsUsed.length, 1)

  assert.equal((await api('PATCH', `/api/goals/${id}`, { accountId: card.id })).status, 400, 'not on a credit card')
  assert.equal((await api('POST', '/api/goals', { name: 'X', targetPoisha: 0 })).status, 400)
  assert.equal((await api('POST', '/api/goals', { name: 'X', targetPoisha: 100, targetDate: '2027-02-30' })).status, 400)

  await createUser(db, { email: 'other@example.test', password: PASSWORD })
  const other = client(app, (await signIn(app, 'other@example.test')).cookie)
  assert.deepEqual((await other<GoalsResponse>('GET', '/api/goals')).body.goals, [])
  assert.equal((await other('PATCH', `/api/goals/${id}`, { name: 'Mine' })).status, 404)
  assert.equal((await other('POST', '/api/goals', { name: 'X', targetPoisha: 100, accountId: savings.id })).status, 400, 'another user’s account is refused')

  const done = (await api<GoalsResponse>('PATCH', `/api/goals/${id}`, { status: 'done' })).body
  assert.equal(done.goals[0].status, 'done')
  assert.equal((await api<{ goals: unknown[] }>('GET', '/api/export')).body.goals.length, 1)
  assert.deepEqual((await api<GoalsResponse>('DELETE', `/api/goals/${id}`)).body.goals, [])
  assert.equal((await api('DELETE', `/api/goals/${id}`)).status, 404)
})
