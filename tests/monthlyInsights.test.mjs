import test from 'node:test'
import assert from 'node:assert/strict'
import { budgetState, summarizeMonth } from '../src/lib/monthlyInsights.ts'

// Amounts are integer poisha (৳1 = 100 poisha).
const transaction = (amount_poisha, kind = 'expense', occurred_on = '2026-09-01', category_id = 'food') => ({ amount_poisha, kind, occurred_on, category_id })

test('monthly totals include every expense, exclude other months, and stay exact in poisha', () => {
  const result = summarizeMonth([
    ...Array.from({ length: 1200 }, () => transaction(10)),
    transaction(20), transaction(5000, 'income'),
    transaction(90000, 'expense', '2026-08-31'), transaction(80000, 'expense', '2026-10-01'),
  ], '2026-09')
  assert.equal(result.spendingPoisha, 12020)
  assert.equal(result.incomePoisha, 5000)
  assert.equal(result.expenseCount, 1201)
  assert.equal(result.categorySpending.get('food'), 12020)
  assert.deepEqual(result.daily[0], { day: 1, spendingPoisha: 12020 })
  assert.deepEqual(result.daily[29], { day: 30, spendingPoisha: 0 })
})

test('category and daily totals reconcile, including uncategorized expenses', () => {
  const result = summarizeMonth([transaction(1000), transaction(2000, 'expense', '2026-09-30', 'housing'), transaction(325, 'expense', '2026-09-02', null)], '2026-09')
  assert.equal(result.categorySpending.get(null), 325)
  assert.equal([...result.categorySpending.values()].reduce((sum, value) => sum + value, 0), result.spendingPoisha)
  assert.equal(result.daily.reduce((sum, value) => sum + value.spendingPoisha, 0), result.spendingPoisha)
})

test('empty months and calendar boundaries have the correct days', () => {
  for (const [month, days] of [['2024-02', 29], ['2026-02', 28], ['2026-12', 31], ['2027-01', 31]]) {
    const result = summarizeMonth([], month)
    assert.equal(result.daily.length, days)
    assert.equal(result.spendingPoisha, 0)
    assert.equal(result.incomePoisha, 0)
    assert.equal(result.expenseCount, 0)
  }
})

test('budget states: near from 80%, reached at 100%, over beyond it', () => {
  assert.equal(budgetState(100, null), 'none')
  assert.equal(budgetState(7999, 10000), 'ok')
  assert.equal(budgetState(8000, 10000), 'near')
  assert.equal(budgetState(10000, 10000), 'reached')
  assert.equal(budgetState(10001, 10000), 'over')
})
