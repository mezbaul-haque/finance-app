// Calendar dates are plain local strings (YYYY-MM-DD) so an expense recorded at
// 11 pm in Dhaka never moves to the next or previous day.

export const DEFAULT_TIME_ZONE = 'Asia/Dhaka'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MONTH_RE = /^(\d{4})-(\d{2})$/

export function isValidDate(value: string): boolean {
  const match = DATE_RE.exec(value)
  if (!match) return false
  const [, y, m, d] = match.map(Number)
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
}

export function isValidMonth(value: string): boolean {
  const match = MONTH_RE.exec(value)
  return !!match && Number(match[2]) >= 1 && Number(match[2]) <= 12
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** Today's date in the given time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string = DEFAULT_TIME_ZONE, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** Minutes after local midnight in the given time zone. */
export function minutesOfDayIn(timeZone: string, now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  const hour = Number(parts.find(part => part.type === 'hour')?.value ?? 0)
  const minute = Number(parts.find(part => part.type === 'minute')?.value ?? 0)
  return hour * 60 + minute
}

export function monthOf(date: string): string {
  return date.slice(0, 7)
}

function toUTC(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function fromUTC(date: Date): string {
  return date.toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  const value = toUTC(date)
  value.setUTCDate(value.getUTCDate() + days)
  return fromUTC(value)
}

/** Adds calendar months, clamping the day to the target month's length (Jan 31 + 1 month → Feb 28/29). */
export function addMonths(date: string, months: number, preferredDay?: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const index = y * 12 + (m - 1) + months
  const year = Math.floor(index / 12)
  const month = (index % 12) + 1
  const day = Math.min(preferredDay ?? d, daysInMonth(year, month))
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function addMonthsToMonth(month: string, months: number): string {
  return addMonths(`${month}-01`, months).slice(0, 7)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((toUTC(to).getTime() - toUTC(from).getTime()) / 86_400_000)
}

export function formatDisplayDate(date: string, today?: string, locale = 'en-GB'): string {
  if (today) {
    if (date === today) return 'Today'
    if (date === addDays(today, -1)) return 'Yesterday'
    if (date === addDays(today, 1)) return 'Tomorrow'
  }
  const sameYear = today ? date.slice(0, 4) === today.slice(0, 4) : false
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' }).format(toUTC(date))
}

export function formatMonth(month: string, locale = 'en-GB'): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(toUTC(`${month}-01`))
}
