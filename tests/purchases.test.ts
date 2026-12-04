import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzePurchase } from '../src/lib/purchase.ts'
import type { PurchaseInputs } from '../src/lib/purchase.ts'
import { client, setup, signIn } from './helpers.ts'

const baseInputs: PurchaseInputs = {
  pricePoisha: 6_000_000,
  today: '2026-12-04',
  desiredBy: null,
  availableFundsPoisha: 30_000_000,
  accountCount: 2,
  savingsBufferPoisha: 10_000_000,
  history: [
    { month: '2026-11', incomePoisha: 9_000_000, spendingPoisha: 6_000_000, transactionCount: 80 },
    { month: '2026-10', incomePoisha: 9_000_000, spendingPoisha: 7_000_000, transactionCount: 75 },
    { month: '2026-09', incomePoisha: 9_000_000, spendingPoisha: 5_000_000, transactionCount: 70 },
  ],
  upcomingBills: [{ name: 'Rent', amountPoisha: 2_200_000, dueOn: '2026-12-05' }, { name: 'Far bill', amountPoisha: 999, dueOn: '2027-03-01' }],
}

test('purchase guidance reserves bills and the buffer before the purchase', () => {
  const result = analyzePurchase(baseInputs)
  assert.equal(result.billsDueSoonPoisha, 2_200_000) // the March bill is outside 30 days
  assert.equal(result.afterPurchasePoisha, 30_000_000 - 2_200_000 - 6_000_000)
  assert.equal(result.headroomPoisha, result.afterPurchasePoisha - 10_000_000)
  assert.equal(result.status, 'covered')
  assert.equal(result.averageSpendingPoisha, 6_000_000)
  assert.equal(result.averageNetPoisha, 3_000_000)
  assert.equal(result.priceShareOfMonthlySpending, 1)
  assert.deepEqual(result.gaps, [])
})

test('purchase guidance estimates the wait when the buffer would be used', () => {
  const result = analyzePurchase({ ...baseInputs, pricePoisha: 20_000_000 })
  assert.equal(result.status, 'uses_buffer')
  assert.equal(result.headroomPoisha, -2_200_000)
  assert.equal(result.monthsToCoverShortfall, 1)
  assert.equal(result.earliestComfortableDate, '2027-01-04')
  assert.equal(analyzePurchase({ ...baseInputs, pricePoisha: 40_000_000 }).status, 'short')
})

test('purchase guidance reports gaps in the history and assumptions', () => {
  const result = analyzePurchase({ ...baseInputs, savingsBufferPoisha: null, upcomingBills: [], history: [{ month: '2026-11', incomePoisha: 0, spendingPoisha: 100, transactionCount: 1 }, { month: '2026-10', incomePoisha: 0, spendingPoisha: 0, transactionCount: 0 }] })
  const text = result.gaps.map(gap => gap.text).join('\n')
  assert.match(text, /No savings buffer/)
  assert.match(text, /Only 1 complete month/)
  assert.match(text, /2026-10/)
  assert.match(text, /No income is recorded/)
  assert.match(text, /No recurring bills/)
  assert.equal(result.monthsToCoverShortfall, null)
})

test('purchase evaluation uses recorded data and never calls a model', async () => {
  const { app } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  const result = await api<{ analysis: { status: string; gaps: unknown[] }; explanationAvailable: boolean; explanationSummary: Record<string, unknown> }>('POST', '/api/purchases/evaluate', { title: 'Fridge', pricePoisha: 6000000 })
  assert.equal(result.status, 200)
  assert.equal(result.body.analysis.status, 'short')
  assert.ok(result.body.analysis.gaps.length > 0)
  assert.equal(result.body.explanationAvailable, false)
  assert.deepEqual(Object.keys(result.body.explanationSummary).sort(), ['availableFundsBDT', 'averageMonthlyIncomeBDT', 'averageMonthlySpendingBDT', 'billsDueNext30DaysBDT', 'desiredBy', 'gaps', 'item', 'leftAfterPurchaseAndBillsBDT', 'monthsOfHistory', 'priceBDT', 'savingsBufferBDT', 'status'])
  assert.equal((await api('POST', '/api/purchases/explain', {})).status, 503)
})
