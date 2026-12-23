import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { HttpError } from '../app.ts'
import type { DB } from '../db.ts'
import { all, get, nowIso, run, transaction } from '../db.ts'
import * as s from '../schemas.ts'
import {
  affectedBy, allTransfers, cardSummaries, categoryMonths, dueReviewCount, getSettings, getTransaction, getTransactionByRequestId, listAccounts, listCategories,
  listTransactions, listTransfers, monthTotals, recentTransactions, TRANSACTION_COLUMNS,
} from '../finance.ts'
import type { AccountInput, AccountResult, Bootstrap, Kind, PeopleAdminBase, MonthInsights, Settings, TransactionInput, TransactionResult } from '../../src/lib/api-types.ts'
import { isValidDate, isValidMonth, monthOf, todayIn } from '../../src/lib/dates.ts'
import { summarizeMonth } from '../../src/lib/monthlyInsights.ts'
import { TIPS } from '../../src/lib/tips.ts'

type Req<Body = unknown, Params = unknown, Query = unknown> = FastifyRequest<{ Body: Body; Params: Params; Querystring: Query }>

export const userToday = (db: DB, userId: string) => todayIn(getSettings(db, userId).timeZone)

const notFound = (what: string) => new HttpError(404, 'not_found', `${what} was not found.`)

/** Confirms the account and category belong to this user and suit the transaction. */
export function checkReferences(db: DB, userId: string, input: { kind: Kind; accountId: string | null; categoryId: string | null }, options: { allowArchived?: string[] } = {}) {
  if (input.accountId) {
    const account = get<{ is_archived: number }>(db, 'SELECT is_archived FROM accounts WHERE user_id = ? AND id = ?', userId, input.accountId)
    if (!account) throw new HttpError(400, 'invalid_account', 'Choose one of your accounts.')
    if (account.is_archived && !options.allowArchived?.includes(input.accountId)) throw new HttpError(400, 'archived_account', 'That account is archived.')
  }
  if (input.categoryId) {
    const category = get<{ kind: Kind }>(db, 'SELECT kind FROM categories WHERE user_id = ? AND id = ?', userId, input.categoryId)
    if (!category) throw new HttpError(400, 'invalid_category', 'Choose one of your categories.')
    if (category.kind !== input.kind) throw new HttpError(400, 'category_kind_mismatch', `Choose an ${input.kind} category.`)
  }
}

const clean = (text: string | null | undefined) => text?.trim() || null

const transactionBody = {
  kind: s.kind, amountPoisha: s.amount, occurredOn: s.date, accountId: s.id, categoryId: s.id,
  merchant: s.shortText(120), note: s.shortText(500),
}

/**
 * Inserts a transaction once per (user, clientRequestId). A retry with the same id
 * returns the stored record instead of creating a duplicate.
 */
export function createTransaction(db: DB, userId: string, clientRequestId: string, input: TransactionInput, recurringRuleId: string | null = null): TransactionResult & { created: boolean } {
  if (!isValidDate(input.occurredOn)) throw new HttpError(400, 'invalid_date', 'Choose a valid date.')
  return transaction(db, () => {
    const existing = getTransactionByRequestId(db, userId, clientRequestId)
    if (existing) {
      const same = existing.kind === input.kind && existing.amountPoisha === input.amountPoisha && existing.occurredOn === input.occurredOn
      if (!same && !recurringRuleId) throw new HttpError(409, 'request_id_reused', 'This save was already used for a different entry. Start a new entry.')
      return { transaction: existing, affected: affectedBy(db, userId, [existing]), replayed: true, created: false }
    }
    checkReferences(db, userId, input)
    const id = randomUUID()
    const now = nowIso()
    run(db, `INSERT INTO transactions (id, user_id, account_id, category_id, kind, amount_poisha, occurred_on, merchant, note, client_request_id, recurring_rule_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, userId, input.accountId, input.categoryId, input.kind, input.amountPoisha, input.occurredOn, clean(input.merchant), clean(input.note), clientRequestId, recurringRuleId, now, now)
    run(db, 'UPDATE user_settings SET last_account_id = ? WHERE user_id = ?', input.accountId, userId)
    const saved = getTransaction(db, userId, id)!
    return { transaction: saved, affected: affectedBy(db, userId, [saved]), created: true }
  })
}

export async function financeRoutes(app: FastifyInstance, { db, config }: AppContext) {
  /** The owner manages this copy's members when it has them, otherwise another copy's when configured. */
  const peopleAdminFor = (role: 'owner' | 'member'): PeopleAdminBase | null =>
    role !== 'owner' ? null : config.membersEnabled ? '/api/admin' : config.remoteAdmin ? '/api/remote-admin' : null

  app.get('/api/bootstrap', async (request): Promise<Bootstrap> => {
    const userId = request.user.id
    const settings = getSettings(db, userId)
    const today = todayIn(settings.timeZone)
    return {
      user: request.user,
      settings,
      today,
      accounts: listAccounts(db, userId),
      categories: listCategories(db, userId, today),
      recent: recentTransactions(db, userId, 20),
      recentTransfers: listTransfers(db, userId, { limit: 20 }).transfers,
      month: monthTotals(db, userId, monthOf(today)),
      categoryMonths: categoryMonths(db, userId, monthOf(today)),
      cards: cardSummaries(db, userId),
      dismissedTips: all<{ key: string }>(db, "SELECT substr(suggestion_key, 5) AS key FROM dismissed_suggestions WHERE user_id = ? AND suggestion_key LIKE 'tip:%'", userId).map(row => row.key),
      dueReviewCount: dueReviewCount(db, userId, today),
      peopleAdmin: peopleAdminFor(request.user.role),
      canDeleteAccount: config.membersEnabled && request.user.role === 'member',
    }
  })

  // ---- Transactions -------------------------------------------------------

  app.post('/api/transactions', {
    schema: { body: s.object({ clientRequestId: s.requestId, ...transactionBody }, ['clientRequestId', 'kind', 'amountPoisha', 'occurredOn', 'accountId', 'categoryId']) },
  }, async (request: Req<TransactionInput & { clientRequestId: string }>, reply) => {
    const { clientRequestId, ...input } = request.body
    const { created, ...result } = createTransaction(db, request.user.id, clientRequestId, input)
    return reply.status(created ? 201 : 200).send(result)
  })

  app.get('/api/transactions', {
    schema: {
      querystring: {
        type: 'object', additionalProperties: false,
        properties: { month: s.month, categoryId: s.id, accountId: s.id, kind: s.kind, q: { type: 'string', maxLength: 80 }, cursor: { type: 'string', maxLength: 300 }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
      },
    },
  }, async (request: Req<unknown, unknown, { month?: string; categoryId?: string; accountId?: string; kind?: Kind; q?: string; cursor?: string; limit: number }>) => {
    if (request.query.month && !isValidMonth(request.query.month)) throw new HttpError(400, 'invalid_month', 'Choose a valid month.')
    return listTransactions(db, request.user.id, { ...request.query, q: request.query.q?.trim() || undefined })
  })

  app.patch('/api/transactions/:id', {
    schema: { params: s.idParams, body: s.object(transactionBody) },
  }, async (request: Req<Partial<TransactionInput>, { id: string }>): Promise<TransactionResult> => {
    const userId = request.user.id
    return transaction(db, () => {
      const before = getTransaction(db, userId, request.params.id)
      if (!before) throw notFound('That transaction')
      const next = { ...before, ...request.body }
      if (!isValidDate(next.occurredOn)) throw new HttpError(400, 'invalid_date', 'Choose a valid date.')
      if (request.body.kind && request.body.kind !== before.kind && !request.body.categoryId) {
        throw new HttpError(400, 'category_kind_mismatch', 'Choose a category for the new type.')
      }
      checkReferences(db, userId, next, { allowArchived: [before.accountId ?? ''] })
      run(db, `UPDATE transactions SET kind = ?, amount_poisha = ?, occurred_on = ?, account_id = ?, category_id = ?, merchant = ?, note = ?, updated_at = ?
               WHERE user_id = ? AND id = ?`,
        next.kind, next.amountPoisha, next.occurredOn, next.accountId, next.categoryId, clean(next.merchant), clean(next.note), nowIso(), userId, before.id)
      const after = getTransaction(db, userId, before.id)!
      return { transaction: after, affected: affectedBy(db, userId, [before, after]) }
    })
  })

  app.delete('/api/transactions/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>) => {
    const userId = request.user.id
    return transaction(db, () => {
      const before = getTransaction(db, userId, request.params.id)
      if (!before) throw notFound('That transaction')
      run(db, 'DELETE FROM transactions WHERE user_id = ? AND id = ?', userId, before.id)
      return { id: before.id, affected: affectedBy(db, userId, [before]) }
    })
  })

  // ---- Insights and budgets -----------------------------------------------

  app.get('/api/insights', {
    schema: { querystring: s.object({ month: s.month }, ['month']) },
  }, async (request: Req<unknown, unknown, { month: string }>): Promise<MonthInsights> => {
    const { month } = request.query
    if (!isValidMonth(month)) throw new HttpError(400, 'invalid_month', 'Choose a valid month.')
    const userId = request.user.id
    const rows = all<{ category_id: string | null; kind: Kind; amount_poisha: number; occurred_on: string }>(db,
      `SELECT category_id, kind, amount_poisha, occurred_on FROM transactions WHERE user_id = ? AND occurred_on >= ? AND occurred_on < ?`,
      userId, `${month}-01`, `${month}-32`)
    const summary = summarizeMonth(rows, month)
    return { month, totals: monthTotals(db, userId, month), categoryMonths: categoryMonths(db, userId, month), daily: summary.daily }
  })

  app.put('/api/budgets', {
    schema: { body: s.object({ month: s.month, categoryId: s.id, amountPoisha: s.amount }, ['month', 'categoryId', 'amountPoisha']) },
  }, async (request: Req<{ month: string; categoryId: string; amountPoisha: number }>) => {
    const { month, categoryId, amountPoisha } = request.body
    const userId = request.user.id
    if (!isValidMonth(month)) throw new HttpError(400, 'invalid_month', 'Choose a valid month.')
    const category = get<{ kind: Kind }>(db, 'SELECT kind FROM categories WHERE user_id = ? AND id = ?', userId, categoryId)
    if (!category || category.kind !== 'expense') throw new HttpError(400, 'invalid_category', 'Budgets need one of your expense categories.')
    run(db, `INSERT INTO budgets (id, user_id, category_id, month, amount_poisha) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (user_id, category_id, month) DO UPDATE SET amount_poisha = excluded.amount_poisha, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      randomUUID(), userId, categoryId, month, amountPoisha)
    return { categoryMonth: categoryMonths(db, userId, month, categoryId)[0] }
  })

  app.delete('/api/budgets/:month/:categoryId', {
    schema: { params: s.object({ month: s.month, categoryId: s.id }, ['month', 'categoryId']) },
  }, async (request: Req<unknown, { month: string; categoryId: string }>) => {
    const { month, categoryId } = request.params
    const result = run(db, 'DELETE FROM budgets WHERE user_id = ? AND month = ? AND category_id = ?', request.user.id, month, categoryId)
    if (!result.changes) throw notFound('That budget')
    return { categoryMonth: categoryMonths(db, request.user.id, month, categoryId)[0] }
  })

  /** Copies the previous month's budgets into a month without replacing any it already has. */
  app.post('/api/budgets/copy-previous', {
    schema: { body: s.object({ month: s.month }, ['month']) },
  }, async (request: Req<{ month: string }>) => {
    const { month } = request.body
    if (!isValidMonth(month)) throw new HttpError(400, 'invalid_month', 'Choose a valid month.')
    const [year, number] = month.split('-').map(Number)
    const previous = number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`
    const userId = request.user.id
    const copied = transaction(db, () => {
      let count = 0
      for (const budget of all<{ category_id: string; amount_poisha: number }>(db, 'SELECT category_id, amount_poisha FROM budgets WHERE user_id = ? AND month = ?', userId, previous)) {
        count += Number(run(db, 'INSERT INTO budgets (id, user_id, category_id, month, amount_poisha) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
          randomUUID(), userId, budget.category_id, month, budget.amount_poisha).changes)
      }
      return count
    })
    return { copied, categoryMonths: categoryMonths(db, userId, month) }
  })

  // ---- Accounts and categories ---------------------------------------------

  const accountKind = { type: 'string', enum: ['cash', 'bank', 'mobile_wallet', 'credit_card', 'other'] }

  const optionalInt = (minimum: number, maximum: number) => ({ anyOf: [{ type: 'integer', minimum, maximum }, { type: 'null' }] })
  const accountFields = {
    name: s.name, kind: accountKind, openingBalancePoisha: s.signedAmount,
    minimumBalancePoisha: { type: 'integer', minimum: 0, maximum: 999_999_999_999 }, isRestricted: { type: 'boolean' }, restrictionNote: s.shortText(200),
    creditLimitPoisha: optionalInt(1, 999_999_999_999), statementDay: optionalInt(1, 31), paymentDueDay: optionalInt(1, 31),
    minimumPaymentBps: optionalInt(0, 10_000), minimumPaymentFloorPoisha: optionalInt(0, 999_999_999_999), dueReminderDays: optionalInt(0, 30),
  }

  /**
   * Writes an account. Card terms apply only to credit cards, and a minimum or a
   * restriction only to other accounts, so the fields that don't fit the type are cleared.
   */
  function writeAccount(userId: string, id: string, next: AccountInput, insert: boolean) {
    const card = next.kind === 'credit_card'
    const cardValue = <T>(value: T | null | undefined) => (card ? value ?? null : null)
    const values = [
      next.name.trim(), next.kind, next.openingBalancePoisha ?? 0,
      card ? 0 : next.minimumBalancePoisha ?? 0, !card && next.isRestricted ? 1 : 0, !card && next.isRestricted ? clean(next.restrictionNote) : null,
      cardValue(next.creditLimitPoisha), cardValue(next.statementDay), cardValue(next.paymentDueDay),
      cardValue(next.minimumPaymentBps), cardValue(next.minimumPaymentFloorPoisha), cardValue(next.dueReminderDays), next.isArchived ? 1 : 0,
    ]
    const columns = `name, kind, opening_balance_poisha, minimum_balance_poisha, is_restricted, restriction_note,
      credit_limit_poisha, statement_day, payment_due_day, minimum_payment_bps, minimum_payment_floor_poisha, due_reminder_days, is_archived`
    if (insert) run(db, `INSERT INTO accounts (id, user_id, ${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, userId, ...values)
    else run(db, `UPDATE accounts SET (${columns}, updated_at) = (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) WHERE user_id = ? AND id = ?`, ...values, userId, id)
  }

  const accountResult = (userId: string, id: string): AccountResult => ({
    account: listAccounts(db, userId).find(account => account.id === id)!,
    cards: cardSummaries(db, userId, [id]),
  })

  app.post('/api/accounts', {
    schema: { body: s.object(accountFields, ['name', 'kind']) },
  }, async (request: Req<AccountInput>, reply) => {
    const id = randomUUID()
    writeAccount(request.user.id, id, { ...request.body, isArchived: false }, true)
    return reply.status(201).send(accountResult(request.user.id, id))
  })

  app.patch('/api/accounts/:id', {
    schema: { params: s.idParams, body: s.object({ ...accountFields, isArchived: { type: 'boolean' } }) },
  }, async (request: Req<Partial<AccountInput>, { id: string }>): Promise<AccountResult> => {
    const userId = request.user.id
    const current = listAccounts(db, userId).find(account => account.id === request.params.id)
    if (!current) throw notFound('That account')
    const next = { ...current, ...request.body }
    if (next.isArchived && !current.isArchived) {
      const active = get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM accounts WHERE user_id = ? AND is_archived = 0', userId)!.count
      if (active <= 1) throw new HttpError(400, 'last_account', 'Keep at least one active account for recording expenses.')
    }
    writeAccount(userId, current.id, next, false)
    if (next.isArchived) run(db, 'UPDATE user_settings SET last_account_id = NULL WHERE user_id = ? AND last_account_id = ?', userId, current.id)
    return accountResult(userId, current.id)
  })

  app.post('/api/categories', {
    schema: { body: s.object({ name: s.name, kind: s.kind, color: s.color }, ['name', 'kind']) },
  }, async (request: Req<{ name: string; kind: Kind; color?: string }>, reply) => {
    const userId = request.user.id
    const name = request.body.name.trim()
    if (get(db, 'SELECT 1 FROM categories WHERE user_id = ? AND kind = ? AND name = ? COLLATE NOCASE', userId, request.body.kind, name)) {
      throw new HttpError(409, 'duplicate_category', 'You already have a category with that name.')
    }
    const id = randomUUID()
    run(db, 'INSERT INTO categories (id, user_id, name, kind, color) VALUES (?, ?, ?, ?, ?)', id, userId, name, request.body.kind, request.body.color ?? '#64748b')
    return reply.status(201).send({ category: listCategories(db, userId, userToday(db, userId)).find(category => category.id === id) })
  })

  app.patch('/api/categories/:id', {
    schema: { params: s.idParams, body: s.object({ name: s.name, color: s.color, isArchived: { type: 'boolean' } }) },
  }, async (request: Req<{ name?: string; color?: string; isArchived?: boolean }, { id: string }>) => {
    const userId = request.user.id
    const current = get<{ name: string; kind: Kind; color: string; is_archived: number }>(db, 'SELECT name, kind, color, is_archived FROM categories WHERE user_id = ? AND id = ?', userId, request.params.id)
    if (!current) throw notFound('That category')
    const name = request.body.name?.trim() ?? current.name
    if (name.toLowerCase() !== current.name.toLowerCase() && get(db, 'SELECT 1 FROM categories WHERE user_id = ? AND kind = ? AND name = ? COLLATE NOCASE AND id <> ?', userId, current.kind, name, request.params.id)) {
      throw new HttpError(409, 'duplicate_category', 'You already have a category with that name.')
    }
    run(db, "UPDATE categories SET name = ?, color = ?, is_archived = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE user_id = ? AND id = ?",
      name, request.body.color ?? current.color, (request.body.isArchived ?? !!current.is_archived) ? 1 : 0, userId, request.params.id)
    return { category: listCategories(db, userId, userToday(db, userId)).find(category => category.id === request.params.id) }
  })

  // ---- Tips -------------------------------------------------------------------

  const tipIds = Object.values(TIPS).flat().map(tip => tip.id)
  app.post('/api/tips/dismiss', {
    schema: { body: s.object({ id: { type: 'string', enum: tipIds } }, ['id']) },
  }, async (request: Req<{ id: string }>) => {
    run(db, 'INSERT INTO dismissed_suggestions (user_id, suggestion_key) VALUES (?, ?) ON CONFLICT DO NOTHING', request.user.id, `tip:${request.body.id}`)
    return { ok: true }
  })

  // ---- Settings -------------------------------------------------------------

  app.patch('/api/settings', {
    schema: {
      body: s.object({
        savingsBufferPoisha: { anyOf: [{ type: 'integer', minimum: 0, maximum: 999_999_999_999 }, { type: 'null' }] },
        notificationsEnabled: { type: 'boolean' },
        billRemindersEnabled: { type: 'boolean' },
        budgetAlertsEnabled: { type: 'boolean' },
        recurringReviewEnabled: { type: 'boolean' },
        quietHoursStart: s.time,
        quietHoursEnd: s.time,
      }),
    },
  }, async (request: Req<Partial<Settings>>): Promise<{ settings: Settings }> => {
    const userId = request.user.id
    const next = { ...getSettings(db, userId), ...request.body }
    if ((next.quietHoursStart === null) !== (next.quietHoursEnd === null)) throw new HttpError(400, 'invalid_quiet_hours', 'Set both a start and an end for quiet hours, or neither.')
    run(db, `UPDATE user_settings SET savings_buffer_poisha = ?, notifications_enabled = ?, bill_reminders_enabled = ?, budget_alerts_enabled = ?,
             recurring_review_enabled = ?, quiet_hours_start = ?, quiet_hours_end = ? WHERE user_id = ?`,
      next.savingsBufferPoisha, next.notificationsEnabled ? 1 : 0, next.billRemindersEnabled ? 1 : 0, next.budgetAlertsEnabled ? 1 : 0,
      next.recurringReviewEnabled ? 1 : 0, next.quietHoursStart, next.quietHoursEnd, userId)
    return { settings: getSettings(db, userId) }
  })

  /** A full export of the owner's records, for their own safekeeping. */
  app.get('/api/export', async (request, reply) => {
    const userId = request.user.id
    const exportData = {
      exportedAt: nowIso(),
      accounts: listAccounts(db, userId),
      categories: listCategories(db, userId, userToday(db, userId)),
      transactions: all(db, `SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE user_id = ? ORDER BY occurred_on, created_at`, userId),
      transfers: allTransfers(db, userId),
      budgets: all(db, 'SELECT category_id, month, amount_poisha FROM budgets WHERE user_id = ? ORDER BY month', userId),
      recurringRules: all(db, 'SELECT * FROM recurring_rules WHERE user_id = ?', userId),
      purchaseDecisions: all(db, 'SELECT * FROM purchase_decisions WHERE user_id = ?', userId),
      goals: all(db, 'SELECT * FROM goals WHERE user_id = ?', userId),
    }
    reply.header('Content-Disposition', `attachment; filename="finance-export-${exportData.exportedAt.slice(0, 10)}.json"`)
    return exportData
  })
}
