import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { HttpError } from '../app.ts'
import type { DB } from '../db.ts'
import { get, nowIso, run, transaction } from '../db.ts'
import * as s from '../schemas.ts'
import { accountBalances, cardSummaries, getTransfer, getTransferByRequestId, listTransfers } from '../finance.ts'
import type { Transfer, TransferDeleteResult, TransferInput, TransferPage, TransferResult } from '../../src/lib/api-types.ts'
import { isValidDate, isValidMonth } from '../../src/lib/dates.ts'

type Req<Body = unknown, Params = unknown, Query = unknown> = FastifyRequest<{ Body: Body; Params: Params; Querystring: Query }>

const clean = (text: string | null | undefined) => text?.trim() || null

/** Both accounts must be this user's and different. Archived accounts are refused unless the transfer already used them. */
function checkTransfer(db: DB, userId: string, input: TransferInput, allowArchived: string[] = []) {
  if (!isValidDate(input.occurredOn)) throw new HttpError(400, 'invalid_date', 'Choose a valid date.')
  if (input.fromAccountId === input.toAccountId) throw new HttpError(400, 'same_account', 'Choose two different accounts.')
  for (const id of [input.fromAccountId, input.toAccountId]) {
    const account = get<{ is_archived: number }>(db, 'SELECT is_archived FROM accounts WHERE user_id = ? AND id = ?', userId, id)
    if (!account) throw new HttpError(400, 'invalid_account', 'Choose one of your accounts.')
    if (account.is_archived && !allowArchived.includes(id)) throw new HttpError(400, 'archived_account', 'That account is archived.')
  }
}

/** New balances, and card figures, for every account the transfers touched. */
function touched(db: DB, userId: string, transfers: (Transfer | null)[]) {
  const ids = [...new Set(transfers.flatMap(item => (item ? [item.fromAccountId, item.toAccountId] : [])))]
  return { accounts: accountBalances(db, userId, ids), cards: cardSummaries(db, userId, ids) }
}

const transferBody = { fromAccountId: s.id, toAccountId: s.id, amountPoisha: s.amount, occurredOn: s.date, note: s.shortText(500) }

export async function transferRoutes(app: FastifyInstance, { db }: AppContext) {
  /** Saved once per (user, clientRequestId): a retry returns the first record. */
  app.post('/api/transfers', {
    schema: { body: s.object({ clientRequestId: s.requestId, ...transferBody }, ['clientRequestId', 'fromAccountId', 'toAccountId', 'amountPoisha', 'occurredOn']) },
  }, async (request: Req<TransferInput & { clientRequestId: string }>, reply) => {
    const userId = request.user.id
    const { clientRequestId, ...input } = request.body
    const result = transaction(db, (): TransferResult & { created: boolean } => {
      const existing = getTransferByRequestId(db, userId, clientRequestId)
      if (existing) {
        const same = existing.fromAccountId === input.fromAccountId && existing.toAccountId === input.toAccountId
          && existing.amountPoisha === input.amountPoisha && existing.occurredOn === input.occurredOn
        if (!same) throw new HttpError(409, 'request_id_reused', 'This save was already used for a different entry. Start a new entry.')
        return { transfer: existing, ...touched(db, userId, [existing]), replayed: true, created: false }
      }
      checkTransfer(db, userId, input)
      const id = randomUUID()
      const now = nowIso()
      run(db, `INSERT INTO transfers (id, user_id, from_account_id, to_account_id, amount_poisha, occurred_on, note, client_request_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, userId, input.fromAccountId, input.toAccountId, input.amountPoisha, input.occurredOn, clean(input.note), clientRequestId, now, now)
      const saved = getTransfer(db, userId, id)!
      return { transfer: saved, ...touched(db, userId, [saved]), created: true }
    })
    const { created, ...body } = result
    return reply.status(created ? 201 : 200).send(body)
  })

  app.get('/api/transfers', {
    schema: {
      querystring: {
        type: 'object', additionalProperties: false,
        properties: { month: s.month, accountId: s.id, q: { type: 'string', maxLength: 80 }, cursor: { type: 'string', maxLength: 300 }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
      },
    },
  }, async (request: Req<unknown, unknown, { month?: string; accountId?: string; q?: string; cursor?: string; limit: number }>): Promise<TransferPage> => {
    if (request.query.month && !isValidMonth(request.query.month)) throw new HttpError(400, 'invalid_month', 'Choose a valid month.')
    return listTransfers(db, request.user.id, { ...request.query, q: request.query.q?.trim() || undefined })
  })

  app.patch('/api/transfers/:id', {
    schema: { params: s.idParams, body: s.object(transferBody) },
  }, async (request: Req<Partial<TransferInput>, { id: string }>): Promise<TransferResult> => {
    const userId = request.user.id
    return transaction(db, () => {
      const before = getTransfer(db, userId, request.params.id)
      if (!before) throw new HttpError(404, 'not_found', 'That transfer was not found.')
      const next = { ...before, ...request.body }
      checkTransfer(db, userId, next, [before.fromAccountId, before.toAccountId])
      run(db, 'UPDATE transfers SET from_account_id = ?, to_account_id = ?, amount_poisha = ?, occurred_on = ?, note = ?, updated_at = ? WHERE user_id = ? AND id = ?',
        next.fromAccountId, next.toAccountId, next.amountPoisha, next.occurredOn, clean(next.note), nowIso(), userId, before.id)
      const after = getTransfer(db, userId, before.id)!
      return { transfer: after, ...touched(db, userId, [before, after]) }
    })
  })

  app.delete('/api/transfers/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>): Promise<TransferDeleteResult> => {
    const userId = request.user.id
    return transaction(db, () => {
      const before = getTransfer(db, userId, request.params.id)
      if (!before) throw new HttpError(404, 'not_found', 'That transfer was not found.')
      run(db, 'DELETE FROM transfers WHERE user_id = ? AND id = ?', userId, before.id)
      return { id: before.id, ...touched(db, userId, [before]) }
    })
  })
}
