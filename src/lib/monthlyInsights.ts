import { daysInMonth } from './dates.ts'

export type MonthlyTransaction = {
  category_id: string | null
  kind: 'income' | 'expense'
  amount_poisha: number
  occurred_on: string
}

export type MonthSummary = {
  incomePoisha: number
  spendingPoisha: number
  expenseCount: number
  categorySpending: Map<string | null, number>
  daily: { day: number; spendingPoisha: number }[]
}

/** Totals for one calendar month (YYYY-MM). Every figure is integer poisha. */
export function summarizeMonth(transactions: Iterable<MonthlyTransaction>, month: string): MonthSummary {
  const [year, monthNumber] = month.split('-').map(Number)
  const daily = Array<number>(daysInMonth(year, monthNumber)).fill(0)
  const categorySpending = new Map<string | null, number>()
  let incomePoisha = 0
  let spendingPoisha = 0
  let expenseCount = 0
  for (const transaction of transactions) {
    if (!transaction.occurred_on.startsWith(`${month}-`)) continue
    if (transaction.kind === 'income') {
      incomePoisha += transaction.amount_poisha
      continue
    }
    if (transaction.kind !== 'expense') continue
    expenseCount++
    spendingPoisha += transaction.amount_poisha
    categorySpending.set(transaction.category_id, (categorySpending.get(transaction.category_id) ?? 0) + transaction.amount_poisha)
    daily[Number(transaction.occurred_on.slice(8, 10)) - 1] += transaction.amount_poisha
  }
  return {
    incomePoisha,
    spendingPoisha,
    expenseCount,
    categorySpending,
    daily: daily.map((spending, index) => ({ day: index + 1, spendingPoisha: spending })),
  }
}

export type BudgetState = 'none' | 'ok' | 'near' | 'reached' | 'over'

/** Near the limit from 80%; reached at exactly 100%; over beyond it. */
export function budgetState(spentPoisha: number, budgetPoisha: number | null | undefined): BudgetState {
  if (!budgetPoisha) return 'none'
  if (spentPoisha > budgetPoisha) return 'over'
  if (spentPoisha === budgetPoisha) return 'reached'
  if (spentPoisha * 10 >= budgetPoisha * 8) return 'near'
  return 'ok'
}
