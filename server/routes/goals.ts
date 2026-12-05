import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { HttpError } from '../app.ts'
import type { DB } from '../db.ts'
import { all, get, nowIso, run } from '../db.ts'
import * as s from '../schemas.ts'
import { listAccounts } from '../finance.ts'
import { monthHistory } from '../purchases.ts'
import { userToday } from './finance.ts'
import { spendablePoisha } from '../../src/lib/accounts.ts'
import { isValidDate } from '../../src/lib/dates.ts'
import type { Goal, GoalInput, GoalsResponse, GoalStatus } from '../../src/lib/goals.ts'
import { goalProgress } from '../../src/lib/goals.ts'
import { averageMonthlyNet } from '../../src/lib/purchase.ts'

type Req<Body = unknown, Params = unknown> = FastifyRequest<{ Body: Body; Params: Params }>

type GoalRow = { id: string; name: string; target_poisha: number; target_date: string | null; account_id: string | null; saved_poisha: number; status: GoalStatus; created_at: string }
const toGoal = (row: GoalRow): Goal => ({
  id: row.id, name: row.name, targetPoisha: row.target_poisha, targetDate: row.target_date, accountId: row.account_id,
  savedPoisha: row.saved_poisha, status: row.status, createdAt: row.created_at,
})

const getGoal = (db: DB, userId: string, id: string) => {
  const row = get<GoalRow>(db, 'SELECT * FROM goals WHERE user_id = ? AND id = ?', userId, id)
  return row ? toGoal(row) : null
}

/** Every goal with its progress. Progress uses the same monthly averages as purchase guidance. */
function goalsFor(db: DB, userId: string): GoalsResponse {
  const today = userToday(db, userId)
  const goals = all<GoalRow>(db, "SELECT * FROM goals WHERE user_id = ? ORDER BY status = 'active' DESC, status = 'done' DESC, created_at", userId).map(toGoal)
  const accounts = new Map(listAccounts(db, userId).map(account => [account.id, account]))
  const { averageNetPoisha, monthsUsed } = averageMonthlyNet(monthHistory(db, userId, today))
  const progress = goals.map(goal => {
    const account = goal.accountId ? accounts.get(goal.accountId) : undefined
    return goalProgress(goal, account ? spendablePoisha(account) : goal.savedPoisha, today, averageNetPoisha)
  })
  return { goals, progress, monthsUsed, today }
}

function checkGoal(db: DB, userId: string, input: Partial<GoalInput>) {
  if (input.targetDate && !isValidDate(input.targetDate)) throw new HttpError(400, 'invalid_date', 'Choose a valid date.')
  if (input.accountId) {
    const account = get<{ kind: string }>(db, 'SELECT kind FROM accounts WHERE user_id = ? AND id = ?', userId, input.accountId)
    if (!account) throw new HttpError(400, 'invalid_account', 'Choose one of your accounts.')
    if (account.kind === 'credit_card') throw new HttpError(400, 'card_account', 'Savings can’t be kept on a credit card. Choose another account.')
  }
}

const goalBody = {
  name: s.name, targetPoisha: s.amount, targetDate: s.nullableDate, accountId: s.nullableId,
  savedPoisha: { type: 'integer', minimum: 0, maximum: 999_999_999_999 }, status: { type: 'string', enum: ['active', 'done', 'archived'] },
}

export async function goalRoutes(app: FastifyInstance, { db }: AppContext) {
  app.get('/api/goals', async (request): Promise<GoalsResponse> => goalsFor(db, request.user.id))

  app.post('/api/goals', { schema: { body: s.object(goalBody, ['name', 'targetPoisha']) } }, async (request: Req<GoalInput>, reply) => {
    const userId = request.user.id
    const body = request.body
    checkGoal(db, userId, body)
    run(db, 'INSERT INTO goals (id, user_id, name, target_poisha, target_date, account_id, saved_poisha, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      randomUUID(), userId, body.name.trim(), body.targetPoisha, body.targetDate ?? null, body.accountId ?? null, body.savedPoisha ?? 0, body.status ?? 'active')
    return reply.status(201).send(goalsFor(db, userId))
  })

  app.patch('/api/goals/:id', { schema: { params: s.idParams, body: s.object(goalBody) } }, async (request: Req<Partial<GoalInput>, { id: string }>): Promise<GoalsResponse> => {
    const userId = request.user.id
    const current = getGoal(db, userId, request.params.id)
    if (!current) throw new HttpError(404, 'not_found', 'That goal was not found.')
    checkGoal(db, userId, request.body)
    const next = { ...current, ...request.body }
    run(db, 'UPDATE goals SET name = ?, target_poisha = ?, target_date = ?, account_id = ?, saved_poisha = ?, status = ?, updated_at = ? WHERE user_id = ? AND id = ?',
      next.name.trim(), next.targetPoisha, next.targetDate, next.accountId, next.savedPoisha, next.status, nowIso(), userId, current.id)
    return goalsFor(db, userId)
  })

  app.delete('/api/goals/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>): Promise<GoalsResponse> => {
    const result = run(db, 'DELETE FROM goals WHERE user_id = ? AND id = ?', request.user.id, request.params.id)
    if (!result.changes) throw new HttpError(404, 'not_found', 'That goal was not found.')
    return goalsFor(db, request.user.id)
  })
}
