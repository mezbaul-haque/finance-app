import test from 'node:test'
import assert from 'node:assert/strict'
import type { Bootstrap, CardSummary } from '../src/lib/api-types.ts'
import { bangla } from '../src/app/bn.ts'
import { pickTip, REASON_TEXT, TIPS } from '../src/lib/tips.ts'
import { client, setup, signIn } from './helpers.ts'

const allTips = Object.values(TIPS).flat()

test('every tip has a quote, a Bangla translation and a checked source; ids are unique', () => {
  assert.equal(new Set(allTips.map(tip => tip.id)).size, allTips.length)
  for (const tip of allTips) {
    assert.ok(tip.quote.length > 10 && tip.quoteBn.length > 10, tip.id)
    assert.match(tip.source.url, /^https:\/\//, tip.id)
    assert.match(tip.source.checkedOn, /^\d{4}-\d{2}-\d{2}$/, tip.id)
    assert.ok(tip.source.publisher && tip.source.title, tip.id)
  }
  for (const text of Object.values(REASON_TEXT)) assert.ok(Object.hasOwn(bangla, text), `Bangla for: ${text}`)
})

const dueCard = { statement: { status: 'due' } } as CardSummary
const base = { cards: [] as CardSummary[], settings: { savingsBufferPoisha: 100 } as Bootstrap['settings'], categoryMonths: [] as Bootstrap['categoryMonths'], today: '2026-12-06' }

test('the tip follows your situation first, skips hidden ones, then falls back to general tips', () => {
  assert.equal(pickTip({ ...base, cards: [dueCard] }, [])?.reason, 'card_statement_due')
  assert.equal(pickTip({ ...base, settings: { savingsBufferPoisha: null } as Bootstrap['settings'] }, [])?.reason, 'no_savings_buffer')
  assert.equal(pickTip({ ...base, categoryMonths: [{ month: '2026-12', categoryId: 'c', spentPoisha: 11, budgetPoisha: 10 }] }, [])?.reason, 'over_budget')
  assert.equal(pickTip(base, [])?.reason, 'general')
  const cardTips = TIPS.card_statement_due.map(tip => tip.id)
  assert.equal(pickTip({ ...base, cards: [dueCard] }, cardTips)?.reason, 'general', 'hiding every card tip moves on')
  assert.equal(pickTip(base, allTips.map(tip => tip.id)), null, 'nothing left to show')
})

test('hiding a tip is remembered for the owner; unknown tip ids are refused', async () => {
  const { app } = await setup()
  const api = client(app, (await signIn(app)).cookie)
  assert.equal((await api('POST', '/api/tips/dismiss', { id: allTips[0].id })).status, 200)
  assert.equal((await api('POST', '/api/tips/dismiss', { id: allTips[0].id })).status, 200, 'hiding twice is fine')
  assert.equal((await api('POST', '/api/tips/dismiss', { id: 'made-up' })).status, 400)
  assert.deepEqual((await api<Bootstrap>('GET', '/api/bootstrap')).body.dismissedTips, [allTips[0].id])
})
