import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { HttpError } from '../app.ts'
import { nowIso, run } from '../db.ts'
import * as s from '../schemas.ts'
import { getSettings, listAccounts } from '../finance.ts'
import { getPurchase, listPurchases, monthHistory, upcomingBills } from '../purchases.ts'
import { userToday } from './finance.ts'
import { fundsBreakdown } from '../../src/lib/accounts.ts'
import { addDays, isValidDate } from '../../src/lib/dates.ts'
import type { PurchaseEvaluation, PurchaseStatus } from '../../src/lib/purchase.ts'
import { analyzePurchase, BILL_WINDOW_DAYS, explanationSummary } from '../../src/lib/purchase.ts'

type Req<Body = unknown, Params = unknown> = FastifyRequest<{ Body: Body; Params: Params }>

export async function purchaseRoutes(app: FastifyInstance, { db }: AppContext) {
  // ---- Purchase guidance --------------------------------------------------------

  const evaluate = (userId: string, title: string, pricePoisha: number, desiredBy: string | null, usableRestrictedIds: string[] = []): PurchaseEvaluation => {
    const settings = getSettings(db, userId)
    const today = userToday(db, userId)
    const accounts = listAccounts(db, userId).filter(account => !account.isArchived)
    const funds = fundsBreakdown(accounts, usableRestrictedIds)
    const analysis = analyzePurchase({
      pricePoisha,
      today,
      desiredBy,
      availableFundsPoisha: funds.availablePoisha,
      heldByMinimumPoisha: funds.heldByMinimumPoisha,
      restrictedExcludedPoisha: funds.restrictedExcludedPoisha,
      restrictedIncludedPoisha: funds.restrictedIncludedPoisha,
      owedPoisha: funds.owedPoisha,
      accountCount: accounts.length,
      savingsBufferPoisha: settings.savingsBufferPoisha,
      history: monthHistory(db, userId, today),
      upcomingBills: upcomingBills(db, userId, today, addDays(today, BILL_WINDOW_DAYS)),
    })
    return { analysis, explanationSummary: explanationSummary(title, analysis), explanationAvailable: false }
  }

  app.post('/api/purchases/evaluate', {
    schema: { body: s.object({ title: { type: 'string', maxLength: 120 }, pricePoisha: s.amount, desiredBy: s.nullableDate, usableRestrictedAccountIds: { type: 'array', maxItems: 50, items: s.id } }, ['pricePoisha']) },
  }, async (request: Req<{ title?: string; pricePoisha: number; desiredBy?: string | null; usableRestrictedAccountIds?: string[] }>) => {
    if (request.body.desiredBy && !isValidDate(request.body.desiredBy)) throw new HttpError(400, 'invalid_date', 'Choose a valid date.')
    return evaluate(request.user.id, request.body.title?.trim() || 'Purchase', request.body.pricePoisha, request.body.desiredBy ?? null, request.body.usableRestrictedAccountIds)
  })

  app.get('/api/purchases', async request => ({ purchases: listPurchases(db, request.user.id) }))

  app.post('/api/purchases', {
    schema: { body: s.object({ title: { type: 'string', minLength: 1, maxLength: 120 }, pricePoisha: s.amount, desiredBy: s.nullableDate, notes: s.shortText(1000) }, ['title', 'pricePoisha']) },
  }, async (request: Req<{ title: string; pricePoisha: number; desiredBy?: string | null; notes?: string | null }>, reply) => {
    if (request.body.desiredBy && !isValidDate(request.body.desiredBy)) throw new HttpError(400, 'invalid_date', 'Choose a valid date.')
    const id = randomUUID()
    run(db, 'INSERT INTO purchase_decisions (id, user_id, title, price_poisha, desired_by, notes) VALUES (?, ?, ?, ?, ?, ?)',
      id, request.user.id, request.body.title.trim(), request.body.pricePoisha, request.body.desiredBy ?? null, request.body.notes?.trim() || null)
    return reply.status(201).send({ purchase: getPurchase(db, request.user.id, id) })
  })

  app.patch('/api/purchases/:id', {
    schema: {
      params: s.idParams,
      body: s.object({ title: { type: 'string', minLength: 1, maxLength: 120 }, pricePoisha: s.amount, desiredBy: s.nullableDate, notes: s.shortText(1000), status: { type: 'string', enum: ['considering', 'bought', 'skipped', 'deferred'] } }),
    },
  }, async (request: Req<{ title?: string; pricePoisha?: number; desiredBy?: string | null; notes?: string | null; status?: PurchaseStatus }, { id: string }>) => {
    const userId = request.user.id
    const current = getPurchase(db, userId, request.params.id)
    if (!current) throw new HttpError(404, 'not_found', 'That purchase was not found.')
    const next = { ...current, ...request.body }
    const decidedAt = next.status === current.status ? current.decidedAt : next.status === 'considering' ? null : nowIso()
    run(db, 'UPDATE purchase_decisions SET title = ?, price_poisha = ?, desired_by = ?, notes = ?, status = ?, decided_at = ?, updated_at = ? WHERE user_id = ? AND id = ?',
      next.title.trim(), next.pricePoisha, next.desiredBy, next.notes?.trim() || null, next.status, decidedAt, nowIso(), userId, current.id)
    return { purchase: getPurchase(db, userId, current.id) }
  })

  app.delete('/api/purchases/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>) => {
    const result = run(db, 'DELETE FROM purchase_decisions WHERE user_id = ? AND id = ?', request.user.id, request.params.id)
    if (!result.changes) throw new HttpError(404, 'not_found', 'That purchase was not found.')
    return { id: request.params.id }
  })

  app.get('/api/purchases/:id/evaluation', {
    schema: { params: s.idParams, querystring: { type: 'object', additionalProperties: false, properties: { restricted: { type: 'string', maxLength: 2000 } } } },
  }, async (request: FastifyRequest<{ Params: { id: string }; Querystring: { restricted?: string } }>) => {
    const purchase = getPurchase(db, request.user.id, request.params.id)
    if (!purchase) throw new HttpError(404, 'not_found', 'That purchase was not found.')
    return evaluate(request.user.id, purchase.title, purchase.pricePoisha, purchase.desiredBy, request.query.restricted?.split(',').filter(Boolean) ?? [])
  })

  // The model provider and what data may be shared are still undecided, so no request leaves the server.
  app.post('/api/purchases/explain', async () => {
    throw new HttpError(503, 'explanation_not_configured', 'AI explanations are not set up yet. The local calculation above is complete on its own.')
  })
}
