import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { HttpError } from '../app.ts'
import { all, get, nowIso, run, transaction } from '../db.ts'
import * as s from '../schemas.ts'
import { getSettings } from '../finance.ts'
import { getRule, listRules } from '../recurring.ts'
import { checkReferences, createTransaction, userToday } from './finance.ts'
import { deliverPending, enqueue } from '../jobs.ts'
import type { PushDevice } from '../../src/lib/api-types.ts'
import { addDays, isValidDate } from '../../src/lib/dates.ts'
import type { HistoryTransaction, RecurringRuleInput } from '../../src/lib/recurring.ts'
import { detectRecurring, nextDueDate, suggestionKey } from '../../src/lib/recurring.ts'

type Req<Body = unknown, Params = unknown> = FastifyRequest<{ Body: Body; Params: Params }>

const ruleBody = {
  name: s.name, kind: s.kind, amountPoisha: s.amount, accountId: s.nullableId, categoryId: s.nullableId,
  frequency: { type: 'string', enum: ['weekly', 'monthly', 'yearly'] }, nextDueOn: s.date,
  remindDaysBefore: { anyOf: [{ type: 'integer', minimum: 0, maximum: 30 }, { type: 'null' }] },
  isActive: { type: 'boolean' }, remindersMuted: { type: 'boolean' },
}

export async function planRoutes(app: FastifyInstance, { db, push }: AppContext) {
  // ---- Recurring entries ------------------------------------------------------

  app.get('/api/recurring', async request => {
    const userId = request.user.id
    const today = userToday(db, userId)
    const rules = listRules(db, userId)
    const due = rules.filter(rule => rule.isActive && rule.nextDueOn <= today).map(rule => ({ ruleId: rule.id, dueOn: rule.nextDueOn }))
    const history = all<HistoryTransaction>(db,
      'SELECT kind, amount_poisha, occurred_on, category_id, account_id, merchant FROM transactions WHERE user_id = ? AND occurred_on >= ? AND merchant IS NOT NULL',
      userId, addDays(today, -200))
    const exclude = new Set([
      ...all<{ suggestion_key: string }>(db, 'SELECT suggestion_key FROM dismissed_suggestions WHERE user_id = ?', userId).map(row => row.suggestion_key),
      ...rules.map(rule => suggestionKey(rule.kind, rule.categoryId, rule.name)),
    ])
    return { today, rules, due, suggestions: detectRecurring(history, today, exclude) }
  })

  const validateRule = (userId: string, body: RecurringRuleInput) => {
    if (!isValidDate(body.nextDueOn)) throw new HttpError(400, 'invalid_date', 'Choose a valid due date.')
    checkReferences(db, userId, body)
  }

  app.post('/api/recurring', {
    schema: { body: s.object(ruleBody, ['name', 'kind', 'amountPoisha', 'frequency', 'nextDueOn']) },
  }, async (request: Req<RecurringRuleInput>, reply) => {
    const userId = request.user.id
    const body = { ...request.body, accountId: request.body.accountId ?? null, categoryId: request.body.categoryId ?? null, remindDaysBefore: request.body.remindDaysBefore ?? null }
    validateRule(userId, body)
    const id = randomUUID()
    run(db, `INSERT INTO recurring_rules (id, user_id, name, kind, amount_poisha, account_id, category_id, frequency, anchor_day, next_due_on, remind_days_before, is_active, reminders_muted)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, userId, body.name.trim(), body.kind, body.amountPoisha, body.accountId, body.categoryId, body.frequency, Number(body.nextDueOn.slice(8, 10)),
      body.nextDueOn, body.remindDaysBefore, body.isActive === false ? 0 : 1, body.remindersMuted ? 1 : 0)
    return reply.status(201).send({ rule: getRule(db, userId, id) })
  })

  app.patch('/api/recurring/:id', {
    schema: { params: s.idParams, body: s.object(ruleBody) },
  }, async (request: Req<Partial<RecurringRuleInput>, { id: string }>) => {
    const userId = request.user.id
    const current = getRule(db, userId, request.params.id)
    if (!current) throw new HttpError(404, 'not_found', 'That recurring entry was not found.')
    const next = { ...current, ...request.body }
    validateRule(userId, next)
    const anchorDay = request.body.nextDueOn ? Number(next.nextDueOn.slice(8, 10)) : current.anchorDay
    run(db, `UPDATE recurring_rules SET name = ?, kind = ?, amount_poisha = ?, account_id = ?, category_id = ?, frequency = ?, anchor_day = ?, next_due_on = ?,
             remind_days_before = ?, is_active = ?, reminders_muted = ?, updated_at = ? WHERE user_id = ? AND id = ?`,
      next.name.trim(), next.kind, next.amountPoisha, next.accountId, next.categoryId, next.frequency, anchorDay, next.nextDueOn,
      next.remindDaysBefore, next.isActive ? 1 : 0, next.remindersMuted ? 1 : 0, nowIso(), userId, current.id)
    return { rule: getRule(db, userId, current.id) }
  })

  app.delete('/api/recurring/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>) => {
    const result = run(db, 'DELETE FROM recurring_rules WHERE user_id = ? AND id = ?', request.user.id, request.params.id)
    if (!result.changes) throw new HttpError(404, 'not_found', 'That recurring entry was not found.')
    return { id: request.params.id }
  })

  /**
   * Records a due occurrence as a transaction. The request id is derived from the rule
   * and due date, so confirming the same occurrence twice can never create two entries.
   */
  app.post('/api/recurring/:id/confirm', {
    schema: { params: s.idParams, body: s.object({ dueOn: s.date, amountPoisha: s.amount, occurredOn: s.date, accountId: s.id, categoryId: s.id }, ['dueOn']) },
  }, async (request: Req<{ dueOn: string; amountPoisha?: number; occurredOn?: string; accountId?: string; categoryId?: string }, { id: string }>) => {
    const userId = request.user.id
    const rule = getRule(db, userId, request.params.id)
    if (!rule) throw new HttpError(404, 'not_found', 'That recurring entry was not found.')
    const accountId = request.body.accountId ?? rule.accountId ?? getSettings(db, userId).lastAccountId
    const categoryId = request.body.categoryId ?? rule.categoryId
    if (!accountId || !categoryId) throw new HttpError(400, 'incomplete_rule', 'Choose an account and category for this entry.')
    return transaction(db, () => {
      const result = createTransaction(db, userId, `recurring:${rule.id}:${request.body.dueOn}`, {
        kind: rule.kind,
        amountPoisha: request.body.amountPoisha ?? rule.amountPoisha,
        occurredOn: request.body.occurredOn ?? request.body.dueOn,
        accountId,
        categoryId,
        merchant: rule.name,
        note: null,
      }, rule.id)
      if (rule.nextDueOn === request.body.dueOn) {
        run(db, 'UPDATE recurring_rules SET next_due_on = ?, updated_at = ? WHERE id = ?', nextDueDate(rule.nextDueOn, rule.frequency, rule.anchorDay), nowIso(), rule.id)
      }
      return { ...result, rule: getRule(db, userId, rule.id) }
    })
  })

  app.post('/api/recurring/:id/skip', {
    schema: { params: s.idParams, body: s.object({ dueOn: s.date }, ['dueOn']) },
  }, async (request: Req<{ dueOn: string }, { id: string }>) => {
    const userId = request.user.id
    const rule = getRule(db, userId, request.params.id)
    if (!rule) throw new HttpError(404, 'not_found', 'That recurring entry was not found.')
    if (rule.nextDueOn === request.body.dueOn) {
      run(db, 'UPDATE recurring_rules SET next_due_on = ?, updated_at = ? WHERE id = ?', nextDueDate(rule.nextDueOn, rule.frequency, rule.anchorDay), nowIso(), rule.id)
    }
    return { rule: getRule(db, userId, rule.id) }
  })

  app.post('/api/recurring/suggestions/dismiss', {
    schema: { body: s.object({ key: { type: 'string', minLength: 1, maxLength: 300 } }, ['key']) },
  }, async (request: Req<{ key: string }>) => {
    run(db, 'INSERT INTO dismissed_suggestions (user_id, suggestion_key) VALUES (?, ?) ON CONFLICT DO NOTHING', request.user.id, request.body.key)
    return { ok: true }
  })

  // ---- Push notifications ----------------------------------------------------------

  app.get('/api/push', async request => ({
    publicKey: push.publicKey,
    subscriptions: get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM push_subscriptions WHERE user_id = ?', request.user.id)!.count,
  }))

  app.post('/api/push/subscriptions', {
    schema: {
      body: s.object({
        endpoint: { type: 'string', minLength: 10, maxLength: 1000, pattern: '^https://' },
        keys: s.object({ p256dh: { type: 'string', minLength: 1, maxLength: 200 }, auth: { type: 'string', minLength: 1, maxLength: 100 } }, ['p256dh', 'auth']),
      }, ['endpoint', 'keys']),
    },
  }, async (request: Req<{ endpoint: string; keys: { p256dh: string; auth: string } }>) => {
    if (!push.configured) throw new HttpError(503, 'push_not_configured', 'Notifications are not set up on the server yet.')
    if (!push.accepts(request.body.endpoint)) throw new HttpError(400, 'unknown_push_service', 'This browser’s notification service isn’t supported.')
    run(db, `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, failure_count = 0`,
      randomUUID(), request.user.id, request.body.endpoint, request.body.keys.p256dh, request.body.keys.auth, request.headers['user-agent']?.slice(0, 200) ?? null)
    return { ok: true }
  })

  /**
   * The app names its own device after loading. If someone else used this device before, their
   * subscription is removed, so their reminders stop arriving here. Says whether the
   * signed-in person gets notifications on it.
   */
  app.post('/api/push/device', {
    schema: { body: s.object({ endpoint: { type: 'string', minLength: 10, maxLength: 1000 } }, ['endpoint']) },
  }, async (request: Req<{ endpoint: string }>): Promise<PushDevice> => {
    const { endpoint } = request.body
    run(db, 'DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id <> ?', endpoint, request.user.id)
    return { subscribed: !!get(db, 'SELECT 1 FROM push_subscriptions WHERE endpoint = ? AND user_id = ?', endpoint, request.user.id) }
  })

  app.post('/api/push/unsubscribe', {
    schema: { body: s.object({ endpoint: { type: 'string', minLength: 10, maxLength: 1000 } }, ['endpoint']) },
  }, async (request: Req<{ endpoint: string }>) => {
    run(db, 'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', request.user.id, request.body.endpoint)
    return { ok: true }
  })

  app.post('/api/push/test', async request => {
    if (!push.configured) throw new HttpError(503, 'push_not_configured', 'Notifications are not set up on the server yet.')
    const now = new Date()
    enqueue(db, {
      userId: request.user.id, key: `test:${randomUUID()}`, kind: 'test', title: 'Finance notifications are on',
      body: 'Bill reminders and budget alerts will arrive here.', url: '/settings',
      deliverAfter: now.toISOString(), expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
    })
    return deliverPending(db, push, now, request.user.id)
  })
}
