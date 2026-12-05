import { addDays, addMonths, daysBetween } from './dates.ts'

// Purchase guidance is calculated locally from recorded data and the owner's own
// assumptions. It describes the impact of a purchase; it never decides for them.

export const BILL_WINDOW_DAYS = 30
export const HISTORY_MONTHS = 3

export type MonthHistory = { month: string; incomePoisha: number; spendingPoisha: number; transactionCount: number }
export type UpcomingBill = { name: string; amountPoisha: number; dueOn: string }

export type PurchaseInputs = {
  pricePoisha: number
  today: string
  desiredBy: string | null
  availableFundsPoisha: number
  accountCount: number
  /** Explains what availableFundsPoisha leaves out; all optional and 0 by default. */
  heldByMinimumPoisha?: number
  restrictedExcludedPoisha?: number
  restrictedIncludedPoisha?: number
  owedPoisha?: number
  savingsBufferPoisha: number | null
  /** Complete months before the current one, most recent first. */
  history: MonthHistory[]
  upcomingBills: UpcomingBill[]
}

export type AffordabilityStatus = 'covered' | 'uses_buffer' | 'short'

export type Gap = { severity: 'warning' | 'info'; text: string }

export type PurchaseAnalysis = {
  status: AffordabilityStatus
  headline: string
  pricePoisha: number
  availableFundsPoisha: number
  billsDueSoonPoisha: number
  billsDueSoon: UpcomingBill[]
  savingsBufferPoisha: number
  afterPurchasePoisha: number
  headroomPoisha: number
  monthsUsed: string[]
  averageIncomePoisha: number | null
  averageSpendingPoisha: number | null
  averageNetPoisha: number | null
  priceShareOfMonthlySpending: number | null
  runwayMonthsAfter: number | null
  monthsToCoverShortfall: number | null
  earliestComfortableDate: string | null
  desiredBy: string | null
  projectedHeadroomAtDesiredByPoisha: number | null
  gaps: Gap[]
  assumptions: string[]
}

/** "৳1,234" for messages that are matched and translated by pattern. */
const bdt = (poisha: number) => `৳${Math.round(poisha / 100).toLocaleString('en-US')}`

const average = (values: number[]) => (values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null)

/** Average monthly income minus spending over up to HISTORY_MONTHS recent complete months that have records. */
export function averageMonthlyNet(history: MonthHistory[]): { averageNetPoisha: number | null; monthsUsed: string[] } {
  const recorded = history.filter(month => month.transactionCount > 0).slice(0, HISTORY_MONTHS)
  const income = average(recorded.map(month => month.incomePoisha))
  const spending = average(recorded.map(month => month.spendingPoisha))
  return { averageNetPoisha: income !== null && spending !== null ? income - spending : null, monthsUsed: recorded.map(month => month.month) }
}

export function analyzePurchase(input: PurchaseInputs): PurchaseAnalysis {
  const windowEnd = addDays(input.today, BILL_WINDOW_DAYS)
  const billsDueSoon = input.upcomingBills
    .filter(bill => bill.dueOn >= input.today && bill.dueOn <= windowEnd)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
  const billsDueSoonPoisha = billsDueSoon.reduce((sum, bill) => sum + bill.amountPoisha, 0)
  const savingsBufferPoisha = input.savingsBufferPoisha ?? 0
  const afterPurchasePoisha = input.availableFundsPoisha - billsDueSoonPoisha - input.pricePoisha
  const headroomPoisha = afterPurchasePoisha - savingsBufferPoisha

  const recorded = input.history.filter(month => month.transactionCount > 0).slice(0, HISTORY_MONTHS)
  const averageIncomePoisha = average(recorded.map(month => month.incomePoisha))
  const averageSpendingPoisha = average(recorded.map(month => month.spendingPoisha))
  const averageNetPoisha = averageIncomePoisha !== null && averageSpendingPoisha !== null ? averageIncomePoisha - averageSpendingPoisha : null

  const status: AffordabilityStatus = headroomPoisha >= 0 ? 'covered' : afterPurchasePoisha >= 0 ? 'uses_buffer' : 'short'

  let monthsToCoverShortfall: number | null = null
  let earliestComfortableDate: string | null = null
  if (headroomPoisha < 0 && averageNetPoisha !== null && averageNetPoisha > 0) {
    monthsToCoverShortfall = Math.ceil(-headroomPoisha / averageNetPoisha)
    earliestComfortableDate = addMonths(input.today, monthsToCoverShortfall)
  } else if (headroomPoisha >= 0) {
    earliestComfortableDate = input.today
  }

  let projectedHeadroomAtDesiredByPoisha: number | null = null
  if (input.desiredBy && input.desiredBy > input.today && averageNetPoisha !== null) {
    const months = daysBetween(input.today, input.desiredBy) / 30.44
    projectedHeadroomAtDesiredByPoisha = Math.round(headroomPoisha + averageNetPoisha * months)
  }

  const gaps: Gap[] = []
  if (input.accountCount === 0) gaps.push({ severity: 'warning', text: 'No accounts are recorded, so available funds are unknown and counted as ৳0.' })
  if (input.savingsBufferPoisha === null) gaps.push({ severity: 'warning', text: 'No savings buffer is set. The calculation treats the buffer as ৳0; set one in Settings.' })
  if (recorded.length < HISTORY_MONTHS) {
    gaps.push({
      severity: 'warning',
      text: recorded.length === 0
        ? 'No complete month of history is recorded yet, so monthly averages are unavailable.'
        : `Only ${recorded.length} complete month${recorded.length === 1 ? '' : 's'} of history ${recorded.length === 1 ? 'is' : 'are'} recorded; averages use ${HISTORY_MONTHS} when available.`,
    })
  }
  const emptyMonths = input.history.slice(0, HISTORY_MONTHS).filter(month => month.transactionCount === 0).map(month => month.month)
  if (emptyMonths.length && recorded.length) gaps.push({ severity: 'info', text: `No transactions are recorded for ${emptyMonths.join(', ')}; those months are left out of the averages.` })
  if (recorded.length && recorded.every(month => month.incomePoisha === 0)) gaps.push({ severity: 'warning', text: 'No income is recorded in the months used, so saving-up estimates are unavailable.' })
  if (input.heldByMinimumPoisha) gaps.push({ severity: 'info', text: `${bdt(input.heldByMinimumPoisha)} is held as minimum balances your banks require and isn’t counted.` })
  if (input.restrictedExcludedPoisha) gaps.push({ severity: 'info', text: `${bdt(input.restrictedExcludedPoisha)} in restricted accounts isn’t counted. Tick an account if this shop accepts it.` })
  if (input.restrictedIncludedPoisha) gaps.push({ severity: 'info', text: `${bdt(input.restrictedIncludedPoisha)} from restricted accounts is counted because you said this shop accepts it.` })
  if (input.owedPoisha) gaps.push({ severity: 'info', text: `${bdt(input.owedPoisha)} you owe (such as credit card balances) is subtracted from available funds.` })
  if (input.upcomingBills.length === 0) gaps.push({ severity: 'info', text: 'No recurring bills are set up, so nothing is reserved for upcoming bills.' })

  const assumptions = [
    'Available funds are what you can spend: each account’s balance above its minimum, minus what you owe. Restricted balances count only where you say they’re accepted. Transfers between your accounts don’t change the total.',
    `Bills due within ${BILL_WINDOW_DAYS} days (by ${windowEnd}) are reserved before the purchase.`,
    `Monthly averages use up to ${HISTORY_MONTHS} recent complete months that have records; the current month is excluded.`,
    'Saving-up estimates assume your average monthly net income continues unchanged.',
    'Unrecorded cash, debts, and irregular costs are not included.',
  ]

  const headline = status === 'covered'
    ? 'Your recorded funds cover this purchase, upcoming bills, and your savings buffer.'
    : status === 'uses_buffer'
      ? 'Your recorded funds cover this purchase and upcoming bills, but it would dip into your savings buffer.'
      : 'Your recorded funds don’t cover this purchase together with upcoming bills.'

  return {
    status,
    headline,
    pricePoisha: input.pricePoisha,
    availableFundsPoisha: input.availableFundsPoisha,
    billsDueSoonPoisha,
    billsDueSoon,
    savingsBufferPoisha,
    afterPurchasePoisha,
    headroomPoisha,
    monthsUsed: recorded.map(month => month.month),
    averageIncomePoisha,
    averageSpendingPoisha,
    averageNetPoisha,
    priceShareOfMonthlySpending: averageSpendingPoisha ? input.pricePoisha / averageSpendingPoisha : null,
    runwayMonthsAfter: averageSpendingPoisha ? afterPurchasePoisha / averageSpendingPoisha : null,
    monthsToCoverShortfall,
    earliestComfortableDate,
    desiredBy: input.desiredBy,
    projectedHeadroomAtDesiredByPoisha,
    gaps,
    assumptions,
  }
}

/**
 * The only data that would be sent to an explanation model: rounded aggregate
 * figures and the item title. No merchants, notes, account names or transactions.
 */
export function explanationSummary(title: string, analysis: PurchaseAnalysis) {
  const bdt = (poisha: number | null) => (poisha === null ? null : Math.round(poisha / 100))
  return {
    item: title,
    priceBDT: bdt(analysis.pricePoisha),
    availableFundsBDT: bdt(analysis.availableFundsPoisha),
    billsDueNext30DaysBDT: bdt(analysis.billsDueSoonPoisha),
    savingsBufferBDT: bdt(analysis.savingsBufferPoisha),
    leftAfterPurchaseAndBillsBDT: bdt(analysis.afterPurchasePoisha),
    averageMonthlyIncomeBDT: bdt(analysis.averageIncomePoisha),
    averageMonthlySpendingBDT: bdt(analysis.averageSpendingPoisha),
    monthsOfHistory: analysis.monthsUsed.length,
    status: analysis.status,
    desiredBy: analysis.desiredBy,
    gaps: analysis.gaps.map(gap => gap.text),
  }
}

// API shapes for saved purchases and evaluations.
export type PurchaseStatus = 'considering' | 'bought' | 'skipped' | 'deferred'
export type Purchase = {
  id: string
  title: string
  pricePoisha: number
  desiredBy: string | null
  notes: string | null
  status: PurchaseStatus
  createdAt: string
  decidedAt: string | null
}

export type PurchaseEvaluation = {
  analysis: PurchaseAnalysis
  /** Exactly what an explanation model would receive, shown for approval. */
  explanationSummary: Record<string, unknown>
  explanationAvailable: boolean
}
