import type { DB } from './db.ts'
import { all, get } from './db.ts'
import { monthRange, monthTotals } from './finance.ts'
import { listRules } from './recurring.ts'
import { addMonthsToMonth, monthOf } from '../src/lib/dates.ts'
import { nextDueDate } from '../src/lib/recurring.ts'
import type { MonthHistory, Purchase, PurchaseStatus, UpcomingBill } from '../src/lib/purchase.ts'

// Inputs for purchase guidance and saved purchase decisions, scoped to the signed-in user.

export function upcomingBills(db: DB, userId: string, today: string, until: string): UpcomingBill[] {
  const bills: UpcomingBill[] = []
  for (const rule of listRules(db, userId)) {
    if (!rule.isActive || rule.kind !== 'expense') continue
    let due = rule.nextDueOn
    // An overdue, unconfirmed bill is still owed, so it counts as due today.
    if (due < today) {
      bills.push({ name: rule.name, amountPoisha: rule.amountPoisha, dueOn: today })
      due = nextDueDate(due, rule.frequency, rule.anchorDay)
      while (due < today) due = nextDueDate(due, rule.frequency, rule.anchorDay)
    }
    for (let guard = 0; due <= until && guard < 60; guard++) {
      bills.push({ name: rule.name, amountPoisha: rule.amountPoisha, dueOn: due })
      due = nextDueDate(due, rule.frequency, rule.anchorDay)
    }
  }
  return bills
}

/** Totals for the `count` complete months before `today`'s month, most recent first. */
export function monthHistory(db: DB, userId: string, today: string, count = 6): MonthHistory[] {
  const history: MonthHistory[] = []
  for (let offset = 1; offset <= count; offset++) {
    const month = addMonthsToMonth(monthOf(today), -offset)
    const totals = monthTotals(db, userId, month)
    const [start, end] = monthRange(month)
    const transactionCount = get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM transactions WHERE user_id = ? AND occurred_on >= ? AND occurred_on < ?', userId, start, end)?.count ?? 0
    history.push({ month, incomePoisha: totals.incomePoisha, spendingPoisha: totals.spendingPoisha, transactionCount })
  }
  return history
}

type PurchaseRow = { id: string; title: string; price_poisha: number; desired_by: string | null; notes: string | null; status: PurchaseStatus; created_at: string; decided_at: string | null }
export const toPurchase = (row: PurchaseRow): Purchase => ({
  id: row.id, title: row.title, pricePoisha: row.price_poisha, desiredBy: row.desired_by, notes: row.notes, status: row.status, createdAt: row.created_at, decidedAt: row.decided_at,
})
export function listPurchases(db: DB, userId: string): Purchase[] {
  return all<PurchaseRow>(db, "SELECT * FROM purchase_decisions WHERE user_id = ? ORDER BY status = 'considering' DESC, created_at DESC", userId).map(toPurchase)
}
export function getPurchase(db: DB, userId: string, id: string): Purchase | null {
  const row = get<PurchaseRow>(db, 'SELECT * FROM purchase_decisions WHERE user_id = ? AND id = ?', userId, id)
  return row ? toPurchase(row) : null
}
