import type { Kind } from './api-types.ts'
import { addDays, addMonths, addMonthsToMonth, monthOf } from './dates.ts'

export type Frequency = 'weekly' | 'monthly' | 'yearly'
export const FREQUENCIES: Frequency[] = ['weekly', 'monthly', 'yearly']

export type RecurringRule = {
  id: string
  name: string
  kind: Kind
  amountPoisha: number
  accountId: string | null
  categoryId: string | null
  frequency: Frequency
  anchorDay: number
  nextDueOn: string
  remindDaysBefore: number | null
  isActive: boolean
  remindersMuted: boolean
}

export type RecurringRuleInput = {
  name: string
  kind: Kind
  amountPoisha: number
  accountId: string | null
  categoryId: string | null
  frequency: Frequency
  nextDueOn: string
  remindDaysBefore: number | null
  isActive?: boolean
  remindersMuted?: boolean
}

/**
 * The due date after `date`. Monthly and yearly rules keep their anchor day, so a
 * bill due on the 31st falls on Feb 28 and returns to the 31st in March.
 */
export function nextDueDate(date: string, frequency: Frequency, anchorDay: number): string {
  if (frequency === 'weekly') return addDays(date, 7)
  return addMonths(date, frequency === 'monthly' ? 1 : 12, anchorDay)
}

export type HistoryTransaction = {
  kind: 'income' | 'expense'
  amount_poisha: number
  occurred_on: string
  category_id: string | null
  account_id: string | null
  merchant: string | null
}

export type RecurringSuggestion = {
  key: string
  name: string
  kind: 'income' | 'expense'
  categoryId: string | null
  accountId: string | null
  amountPoisha: number
  dayOfMonth: number
  months: string[]
  nextDueOn: string
}

const normalize = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

/**
 * Suggests monthly rules from history: the same merchant and category in at least
 * three of the last six months, with every amount within 10% of the median.
 * Suggestions are only proposals; the owner reviews them before anything is created.
 */
export function detectRecurring(
  transactions: HistoryTransaction[],
  today: string,
  excludeKeys: Set<string> = new Set(),
): RecurringSuggestion[] {
  const earliestMonth = addMonthsToMonth(monthOf(today), -6)
  const groups = new Map<string, HistoryTransaction[]>()
  for (const transaction of transactions) {
    if (!transaction.merchant?.trim() || monthOf(transaction.occurred_on) < earliestMonth || transaction.occurred_on > today) continue
    const key = `${transaction.kind}:${transaction.category_id ?? ''}:${normalize(transaction.merchant)}`
    groups.set(key, [...(groups.get(key) ?? []), transaction])
  }
  const suggestions: RecurringSuggestion[] = []
  for (const [key, items] of groups) {
    if (excludeKeys.has(key)) continue
    const byMonth = new Map<string, HistoryTransaction>()
    for (const item of items.sort((a, b) => a.occurred_on.localeCompare(b.occurred_on))) byMonth.set(monthOf(item.occurred_on), item)
    if (byMonth.size < 3) continue
    const monthly = [...byMonth.values()]
    const amount = median(monthly.map(item => item.amount_poisha))
    if (monthly.some(item => Math.abs(item.amount_poisha - amount) * 10 > amount)) continue
    const day = median(monthly.map(item => Number(item.occurred_on.slice(8, 10))))
    const latest = monthly[monthly.length - 1]
    let nextDueOn = addMonths(`${monthOf(latest.occurred_on)}-01`, 1, day)
    while (nextDueOn <= today && monthOf(nextDueOn) < monthOf(today)) nextDueOn = addMonths(nextDueOn, 1, day)
    suggestions.push({
      key,
      name: latest.merchant!.trim(),
      kind: latest.kind,
      categoryId: latest.category_id,
      accountId: latest.account_id,
      amountPoisha: amount,
      dayOfMonth: day,
      months: [...byMonth.keys()],
      nextDueOn,
    })
  }
  return suggestions.sort((a, b) => b.months.length - a.months.length || a.name.localeCompare(b.name))
}

export function suggestionKey(kind: string, categoryId: string | null, name: string): string {
  return `${kind}:${categoryId ?? ''}:${normalize(name)}`
}
