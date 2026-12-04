import type { DB } from './db.ts'
import { all, get } from './db.ts'
import type { Kind } from '../src/lib/api-types.ts'
import type { Frequency, RecurringRule } from '../src/lib/recurring.ts'

// Recurring rules. Every query is scoped to the signed-in user.

type RuleRow = {
  id: string; name: string; kind: Kind; amount_poisha: number; account_id: string | null; category_id: string | null; frequency: Frequency
  anchor_day: number; next_due_on: string; remind_days_before: number | null; is_active: number; reminders_muted: number
}
export const toRule = (row: RuleRow): RecurringRule => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  amountPoisha: row.amount_poisha,
  accountId: row.account_id,
  categoryId: row.category_id,
  frequency: row.frequency,
  anchorDay: row.anchor_day,
  nextDueOn: row.next_due_on,
  remindDaysBefore: row.remind_days_before,
  isActive: !!row.is_active,
  remindersMuted: !!row.reminders_muted,
})

export function listRules(db: DB, userId: string): RecurringRule[] {
  return all<RuleRow>(db, 'SELECT * FROM recurring_rules WHERE user_id = ? ORDER BY is_active DESC, next_due_on, name', userId).map(toRule)
}

export function getRule(db: DB, userId: string, id: string): RecurringRule | null {
  const row = get<RuleRow>(db, 'SELECT * FROM recurring_rules WHERE user_id = ? AND id = ?', userId, id)
  return row ? toRule(row) : null
}
