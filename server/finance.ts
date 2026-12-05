import type { DB } from './db.ts'
import { all, get } from './db.ts'
import type { Account, AccountBalance, AccountKind, Affected, Category, CategoryMonth, Kind, MonthTotals, Settings, Transaction, Transfer } from '../src/lib/api-types.ts'
import { addDays, addMonthsToMonth, monthOf, todayIn } from '../src/lib/dates.ts'
import type { CardSummary } from '../src/lib/creditCard.ts'
import { lastStatementDate, summarizeCard } from '../src/lib/creditCard.ts'

// Every query here takes the authenticated user's id and filters on it.

type TransactionRow = {
  id: string; kind: Kind; amount_poisha: number; occurred_on: string; account_id: string | null; category_id: string | null
  merchant: string | null; note: string | null; recurring_rule_id: string | null; created_at: string; updated_at: string
}
export const TRANSACTION_COLUMNS = 'id, kind, amount_poisha, occurred_on, account_id, category_id, merchant, note, recurring_rule_id, created_at, updated_at'

export const toTransaction = (row: TransactionRow): Transaction => ({
  id: row.id,
  kind: row.kind,
  amountPoisha: row.amount_poisha,
  occurredOn: row.occurred_on,
  accountId: row.account_id,
  categoryId: row.category_id,
  merchant: row.merchant,
  note: row.note,
  recurringRuleId: row.recurring_rule_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export function getTransaction(db: DB, userId: string, id: string): Transaction | null {
  const row = get<TransactionRow>(db, `SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE user_id = ? AND id = ?`, userId, id)
  return row ? toTransaction(row) : null
}

export function getTransactionByRequestId(db: DB, userId: string, requestId: string): Transaction | null {
  const row = get<TransactionRow>(db, `SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE user_id = ? AND client_request_id = ?`, userId, requestId)
  return row ? toTransaction(row) : null
}

export function recentTransactions(db: DB, userId: string, limit = 20): Transaction[] {
  return all<TransactionRow>(db, `SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE user_id = ? ORDER BY occurred_on DESC, created_at DESC, id DESC LIMIT ?`, userId, limit).map(toTransaction)
}

export type TransactionFilter = { month?: string; categoryId?: string; accountId?: string; kind?: Kind; q?: string; cursor?: string; limit: number }

export function listTransactions(db: DB, userId: string, filter: TransactionFilter): { transactions: Transaction[]; nextCursor: string | null } {
  const where = ['user_id = ?']
  const params: (string | number)[] = [userId]
  if (filter.month) { where.push('occurred_on >= ? AND occurred_on < ?'); params.push(`${filter.month}-01`, `${addMonthsToMonth(filter.month, 1)}-01`) }
  if (filter.categoryId) { where.push('category_id = ?'); params.push(filter.categoryId) }
  if (filter.accountId) { where.push('account_id = ?'); params.push(filter.accountId) }
  if (filter.kind) { where.push('kind = ?'); params.push(filter.kind) }
  if (filter.q) {
    where.push("(merchant LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')")
    const pattern = `%${filter.q.replace(/[\\%_]/g, char => `\\${char}`)}%`
    params.push(pattern, pattern)
  }
  if (filter.cursor) {
    const [occurredOn, createdAt, id] = Buffer.from(filter.cursor, 'base64url').toString('utf8').split('|')
    if (occurredOn && createdAt && id) {
      where.push('(occurred_on, created_at, id) < (?, ?, ?)')
      params.push(occurredOn, createdAt, id)
    }
  }
  const rows = all<TransactionRow>(db, `SELECT ${TRANSACTION_COLUMNS} FROM transactions WHERE ${where.join(' AND ')} ORDER BY occurred_on DESC, created_at DESC, id DESC LIMIT ?`, ...params, filter.limit + 1)
  const page = rows.slice(0, filter.limit)
  const last = page[page.length - 1]
  return {
    transactions: page.map(toTransaction),
    nextCursor: rows.length > filter.limit && last ? Buffer.from(`${last.occurred_on}|${last.created_at}|${last.id}`).toString('base64url') : null,
  }
}

export const monthRange = (month: string) => [`${month}-01`, `${addMonthsToMonth(month, 1)}-01`] as const

export function monthTotals(db: DB, userId: string, month: string): MonthTotals {
  const row = get<{ income: number | null; spending: number | null; expenses: number }>(db,
    `SELECT SUM(CASE WHEN kind = 'income' THEN amount_poisha END) AS income,
            SUM(CASE WHEN kind = 'expense' THEN amount_poisha END) AS spending,
            COUNT(CASE WHEN kind = 'expense' THEN 1 END) AS expenses
     FROM transactions WHERE user_id = ? AND occurred_on >= ? AND occurred_on < ?`, userId, ...monthRange(month))
  return { month, incomePoisha: row?.income ?? 0, spendingPoisha: row?.spending ?? 0, expenseCount: row?.expenses ?? 0 }
}

/** Spending and budget for every expense category that is active, budgeted or has spending that month. */
export function categoryMonths(db: DB, userId: string, month: string, onlyCategoryId?: string): CategoryMonth[] {
  const [start, end] = monthRange(month)
  const rows = all<{ id: string; spent: number | null; budget: number | null }>(db,
    `SELECT c.id,
            (SELECT SUM(amount_poisha) FROM transactions t WHERE t.user_id = c.user_id AND t.category_id = c.id AND t.kind = 'expense' AND t.occurred_on >= ? AND t.occurred_on < ?) AS spent,
            (SELECT amount_poisha FROM budgets b WHERE b.user_id = c.user_id AND b.category_id = c.id AND b.month = ?) AS budget
     FROM categories c
     WHERE c.user_id = ? AND c.kind = 'expense' ${onlyCategoryId ? 'AND c.id = ?' : ''}
     ORDER BY c.name`, start, end, month, userId, ...(onlyCategoryId ? [onlyCategoryId] : []))
  return rows.map(row => ({ month, categoryId: row.id, spentPoisha: row.spent ?? 0, budgetPoisha: row.budget }))
}

/** Opening balance + income − expenses + transfers in − transfers out, up to and including `until` when given. */
export function accountBalances(db: DB, userId: string, ids?: string[], until = '9999-12-31'): AccountBalance[] {
  const rows = all<{ id: string; balance: number }>(db,
    `SELECT a.id, a.opening_balance_poisha
       + COALESCE((SELECT SUM(CASE WHEN kind = 'income' THEN amount_poisha ELSE -amount_poisha END) FROM transactions t WHERE t.user_id = a.user_id AND t.account_id = a.id AND t.occurred_on <= ?1), 0)
       + COALESCE((SELECT SUM(amount_poisha) FROM transfers r WHERE r.user_id = a.user_id AND r.to_account_id = a.id AND r.occurred_on <= ?1), 0)
       - COALESCE((SELECT SUM(amount_poisha) FROM transfers r WHERE r.user_id = a.user_id AND r.from_account_id = a.id AND r.occurred_on <= ?1), 0) AS balance
     FROM accounts a WHERE a.user_id = ?2`, until, userId)
  return rows.filter(row => !ids || ids.includes(row.id)).map(row => ({ id: row.id, balancePoisha: row.balance }))
}

/** Totals touched by a write: the months, accounts and expense categories of the old and new records. */
export function affectedBy(db: DB, userId: string, records: (Pick<Transaction, 'occurredOn' | 'accountId' | 'categoryId' | 'kind'> | null)[]): Affected {
  const present = records.filter((record): record is NonNullable<typeof record> => !!record)
  const months = [...new Set(present.map(record => monthOf(record.occurredOn)))]
  const accountIds = [...new Set(present.map(record => record.accountId).filter((id): id is string => !!id))]
  const categoryKeys = new Map<string, { month: string; categoryId: string }>()
  for (const record of present) {
    if (record.kind === 'expense' && record.categoryId) {
      const month = monthOf(record.occurredOn)
      categoryKeys.set(`${month}:${record.categoryId}`, { month, categoryId: record.categoryId })
    }
  }
  return {
    months: months.map(month => monthTotals(db, userId, month)),
    accounts: accountBalances(db, userId, accountIds),
    categoryMonths: [...categoryKeys.values()].flatMap(({ month, categoryId }) => categoryMonths(db, userId, month, categoryId)),
    cards: cardSummaries(db, userId, accountIds),
  }
}

/**
 * Figures for active credit cards (all, or those in `ids`): what's owed, credit left,
 * and the current statement with payments made since it closed.
 */
export function cardSummaries(db: DB, userId: string, ids?: string[]): CardSummary[] {
  const today = todayIn(getSettings(db, userId).timeZone)
  return listAccounts(db, userId)
    .filter(account => account.kind === 'credit_card' && !account.isArchived && (!ids || ids.includes(account.id)))
    .map(account => {
      const statementOn = account.statementDay === null ? null : lastStatementDate(today, account.statementDay)
      const paid = statementOn === null ? 0 : get<{ paid: number }>(db,
        `SELECT COALESCE((SELECT SUM(amount_poisha) FROM transfers WHERE user_id = ?1 AND to_account_id = ?2 AND occurred_on > ?3 AND occurred_on <= ?4), 0)
              + COALESCE((SELECT SUM(amount_poisha) FROM transactions WHERE user_id = ?1 AND account_id = ?2 AND kind = 'income' AND occurred_on > ?3 AND occurred_on <= ?4), 0) AS paid`,
        userId, account.id, statementOn, today)!.paid
      return summarizeCard({
        accountId: account.id,
        today,
        balancePoisha: account.balancePoisha,
        terms: account,
        balanceAtStatementPoisha: statementOn === null ? undefined : accountBalances(db, userId, [account.id], statementOn)[0]?.balancePoisha,
        paidSinceStatementPoisha: paid,
      })
    })
}

type AccountRow = {
  id: string; name: string; kind: AccountKind; opening_balance_poisha: number; is_archived: number
  minimum_balance_poisha: number; is_restricted: number; restriction_note: string | null
  credit_limit_poisha: number | null; statement_day: number | null; payment_due_day: number | null
  minimum_payment_bps: number | null; minimum_payment_floor_poisha: number | null; due_reminder_days: number | null
}
const ACCOUNT_COLUMNS = `id, name, kind, opening_balance_poisha, is_archived, minimum_balance_poisha, is_restricted, restriction_note,
  credit_limit_poisha, statement_day, payment_due_day, minimum_payment_bps, minimum_payment_floor_poisha, due_reminder_days`
export function listAccounts(db: DB, userId: string): Account[] {
  const balances = new Map(accountBalances(db, userId).map(row => [row.id, row.balancePoisha]))
  return all<AccountRow>(db, `SELECT ${ACCOUNT_COLUMNS} FROM accounts WHERE user_id = ? ORDER BY is_archived, created_at`, userId)
    .map(row => ({
      id: row.id, name: row.name, kind: row.kind, openingBalancePoisha: row.opening_balance_poisha, balancePoisha: balances.get(row.id) ?? row.opening_balance_poisha,
      minimumBalancePoisha: row.minimum_balance_poisha, isRestricted: !!row.is_restricted, restrictionNote: row.restriction_note, isArchived: !!row.is_archived,
      creditLimitPoisha: row.credit_limit_poisha, statementDay: row.statement_day, paymentDueDay: row.payment_due_day,
      minimumPaymentBps: row.minimum_payment_bps, minimumPaymentFloorPoisha: row.minimum_payment_floor_poisha, dueReminderDays: row.due_reminder_days,
    }))
}

type CategoryRow = { id: string; name: string; kind: Kind; color: string; is_archived: number; uses: number }
export function listCategories(db: DB, userId: string, today: string): Category[] {
  return all<CategoryRow>(db,
    `SELECT c.id, c.name, c.kind, c.color, c.is_archived,
            (SELECT COUNT(*) FROM transactions t WHERE t.user_id = c.user_id AND t.category_id = c.id AND t.occurred_on >= ?) AS uses
     FROM categories c WHERE c.user_id = ? ORDER BY c.kind, c.name`, addDays(today, -90), userId)
    .map(row => ({ id: row.id, name: row.name, kind: row.kind, color: row.color, isArchived: !!row.is_archived, recentUses: row.uses }))
}

type SettingsRow = {
  time_zone: string; last_account_id: string | null; savings_buffer_poisha: number | null; notifications_enabled: number
  bill_reminders_enabled: number; budget_alerts_enabled: number; recurring_review_enabled: number; quiet_hours_start: string | null; quiet_hours_end: string | null
}
export function getSettings(db: DB, userId: string): Settings {
  const row = get<SettingsRow>(db, 'SELECT * FROM user_settings WHERE user_id = ?', userId)
  if (!row) throw new Error('Settings are missing for this user.')
  return {
    timeZone: row.time_zone,
    lastAccountId: row.last_account_id,
    savingsBufferPoisha: row.savings_buffer_poisha,
    notificationsEnabled: !!row.notifications_enabled,
    billRemindersEnabled: !!row.bill_reminders_enabled,
    budgetAlertsEnabled: !!row.budget_alerts_enabled,
    recurringReviewEnabled: !!row.recurring_review_enabled,
    quietHoursStart: row.quiet_hours_start,
    quietHoursEnd: row.quiet_hours_end,
  }
}

export function dueReviewCount(db: DB, userId: string, today: string): number {
  return get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM recurring_rules WHERE user_id = ? AND is_active = 1 AND next_due_on <= ?', userId, today)?.count ?? 0
}

type TransferRow = { id: string; from_account_id: string; to_account_id: string; amount_poisha: number; occurred_on: string; note: string | null; created_at: string; updated_at: string }
const TRANSFER_COLUMNS = 'id, from_account_id, to_account_id, amount_poisha, occurred_on, note, created_at, updated_at'

const toTransfer = (row: TransferRow): Transfer => ({
  id: row.id,
  fromAccountId: row.from_account_id,
  toAccountId: row.to_account_id,
  amountPoisha: row.amount_poisha,
  occurredOn: row.occurred_on,
  note: row.note,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export function getTransfer(db: DB, userId: string, id: string): Transfer | null {
  const row = get<TransferRow>(db, `SELECT ${TRANSFER_COLUMNS} FROM transfers WHERE user_id = ? AND id = ?`, userId, id)
  return row ? toTransfer(row) : null
}

export function getTransferByRequestId(db: DB, userId: string, requestId: string): Transfer | null {
  const row = get<TransferRow>(db, `SELECT ${TRANSFER_COLUMNS} FROM transfers WHERE user_id = ? AND client_request_id = ?`, userId, requestId)
  return row ? toTransfer(row) : null
}

export function allTransfers(db: DB, userId: string): Transfer[] {
  return all<TransferRow>(db, `SELECT ${TRANSFER_COLUMNS} FROM transfers WHERE user_id = ? ORDER BY occurred_on, created_at`, userId).map(toTransfer)
}

export type TransferFilter = { month?: string; accountId?: string; q?: string; cursor?: string; limit: number }

/** Newest first. An account filter matches either side of the transfer. */
export function listTransfers(db: DB, userId: string, filter: TransferFilter): { transfers: Transfer[]; nextCursor: string | null } {
  const where = ['user_id = ?']
  const params: (string | number)[] = [userId]
  if (filter.month) { where.push('occurred_on >= ? AND occurred_on < ?'); params.push(...monthRange(filter.month)) }
  if (filter.accountId) { where.push('(from_account_id = ? OR to_account_id = ?)'); params.push(filter.accountId, filter.accountId) }
  if (filter.q) { where.push("note LIKE ? ESCAPE '\\'"); params.push(`%${filter.q.replace(/[\\%_]/g, char => `\\${char}`)}%`) }
  if (filter.cursor) {
    const [occurredOn, createdAt, id] = Buffer.from(filter.cursor, 'base64url').toString('utf8').split('|')
    if (occurredOn && createdAt && id) {
      where.push('(occurred_on, created_at, id) < (?, ?, ?)')
      params.push(occurredOn, createdAt, id)
    }
  }
  const rows = all<TransferRow>(db, `SELECT ${TRANSFER_COLUMNS} FROM transfers WHERE ${where.join(' AND ')} ORDER BY occurred_on DESC, created_at DESC, id DESC LIMIT ?`, ...params, filter.limit + 1)
  const page = rows.slice(0, filter.limit)
  const last = page[page.length - 1]
  return {
    transfers: page.map(toTransfer),
    nextCursor: rows.length > filter.limit && last ? Buffer.from(`${last.occurred_on}|${last.created_at}|${last.id}`).toString('base64url') : null,
  }
}
