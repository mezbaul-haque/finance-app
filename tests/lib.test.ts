import test from 'node:test'
import assert from 'node:assert/strict'
import { formatBDT, parseAmountToPoisha, poishaToInput } from '../src/lib/money.ts'
import { addMonths, isValidDate, todayIn } from '../src/lib/dates.ts'

test('amount parsing accepts common input and rejects anything ambiguous', () => {
  assert.equal(parseAmountToPoisha('250'), 25000)
  assert.equal(parseAmountToPoisha('1,250.5'), 125050)
  assert.equal(parseAmountToPoisha('৳ 99.99'), 9999)
  assert.equal(parseAmountToPoisha('0.01'), 1)
  for (const bad of ['', '0', '-5', '1.234', 'abc', '1e5', '.', '10000000000']) assert.equal(parseAmountToPoisha(bad), null, bad)
  assert.equal(poishaToInput(125050), '1250.50')
  assert.equal(poishaToInput(25000), '250')
  assert.equal(formatBDT(123456750), '৳12,34,567.50')
  assert.equal(formatBDT(-5000), '−৳50.00')
})

test('dates use the local calendar day and clamp month ends', () => {
  // 20:30 UTC is already the next day in Dhaka (UTC+6).
  assert.equal(todayIn('Asia/Dhaka', new Date('2026-12-04T20:30:00Z')), '2026-12-05')
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28')
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29')
  assert.equal(isValidDate('2026-02-29'), false)
  assert.equal(isValidDate('2024-02-29'), true)
})
