import { addMonths, daysBetween } from './dates.ts'

// Credit card figures, worked out from the card's terms and your own records.
// What you owe is the negative balance; the statement is what you owed at the
// last statement date, and payments since then (transfers or refunds into the
// card) count against it.

export type CardTerms = {
  creditLimitPoisha: number | null
  statementDay: number | null
  paymentDueDay: number | null
  /** Share of the statement, in basis points: 500 = 5%. */
  minimumPaymentBps: number | null
  minimumPaymentFloorPoisha: number | null
  dueReminderDays: number | null
}

export type CardStatement = {
  /** The most recent statement date on or before today. */
  closedOn: string
  dueOn: string
  daysUntilDue: number
  /** What you owed on the statement date. */
  statementPoisha: number
  /** Payments and refunds into the card since the statement date. */
  paidPoisha: number
  /** Statement still to pay. */
  remainingPoisha: number
  /** Minimum payment still to pay, or null when the card's minimum rule isn't set. */
  minimumRemainingPoisha: number | null
  status: 'nothing_due' | 'paid' | 'due' | 'overdue'
}

export type CardSummary = {
  accountId: string
  owedPoisha: number
  creditLimitPoisha: number | null
  /** Limit minus what you owe; negative when over the limit. */
  availableCreditPoisha: number | null
  /** Share of the limit in use, 0–1 (above 1 when over the limit). */
  utilization: number | null
  /** Null until both the statement day and the due day are set. */
  statement: CardStatement | null
}

/** The date in `date`'s month with day `day`, clamped to the month's last day. */
const onDay = (date: string, day: number) => addMonths(date, 0, day)

/** The most recent statement date on or before today. */
export function lastStatementDate(today: string, statementDay: number): string {
  const thisMonth = onDay(today, statementDay)
  return thisMonth <= today ? thisMonth : addMonths(today, -1, statementDay)
}

/** The first date after the statement date that falls on the due day. */
export function paymentDueDate(statementDate: string, dueDay: number): string {
  const sameMonth = onDay(statementDate, dueDay)
  return sameMonth > statementDate ? sameMonth : addMonths(statementDate, 1, dueDay)
}

/** The larger of the percentage and the floor, never more than the statement. */
export function minimumPayment(statementPoisha: number, bps: number | null, floorPoisha: number | null): number | null {
  if (bps === null && floorPoisha === null) return null
  const share = Math.ceil((statementPoisha * (bps ?? 0)) / 10_000)
  return Math.min(statementPoisha, Math.max(share, floorPoisha ?? 0))
}

export function summarizeCard(input: {
  accountId: string
  today: string
  balancePoisha: number
  terms: CardTerms
  /** Balance at the end of the last statement date; needed only when the terms set a statement. */
  balanceAtStatementPoisha?: number
  /** Money into the card after the statement date, up to today. */
  paidSinceStatementPoisha?: number
}): CardSummary {
  const { terms } = input
  const owedPoisha = Math.max(0, -input.balancePoisha)
  const limit = terms.creditLimitPoisha
  let statement: CardStatement | null = null
  if (terms.statementDay !== null && terms.paymentDueDay !== null) {
    const closedOn = lastStatementDate(input.today, terms.statementDay)
    const dueOn = paymentDueDate(closedOn, terms.paymentDueDay)
    const statementPoisha = Math.max(0, -(input.balanceAtStatementPoisha ?? 0))
    const paidPoisha = input.paidSinceStatementPoisha ?? 0
    const remainingPoisha = Math.max(0, statementPoisha - paidPoisha)
    const minimum = minimumPayment(statementPoisha, terms.minimumPaymentBps, terms.minimumPaymentFloorPoisha)
    const daysUntilDue = daysBetween(input.today, dueOn)
    statement = {
      closedOn, dueOn, daysUntilDue, statementPoisha, paidPoisha, remainingPoisha,
      minimumRemainingPoisha: minimum === null ? null : Math.max(0, minimum - paidPoisha),
      status: statementPoisha === 0 ? 'nothing_due' : remainingPoisha === 0 ? 'paid' : daysUntilDue < 0 ? 'overdue' : 'due',
    }
  }
  return {
    accountId: input.accountId,
    owedPoisha,
    creditLimitPoisha: limit,
    availableCreditPoisha: limit === null ? null : limit - owedPoisha,
    utilization: limit === null ? null : owedPoisha / limit,
    statement,
  }
}
