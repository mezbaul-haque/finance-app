// BDT amounts are stored and calculated as integer poisha (1 BDT = 100 poisha)
// so totals never pick up floating-point drift.

export const MAX_AMOUNT_POISHA = 999_999_999_999 // ৳9,999,999,999.99

const currencyFormatter = (locale: string, digits: number) => new Intl.NumberFormat(locale, {
  style: 'currency',
  currency: 'BDT',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: digits,
  maximumFractionDigits: digits,
})

const formatters = {
  en: { decimal: currencyFormatter('en-IN', 2), whole: currencyFormatter('en-IN', 0) },
  bn: { decimal: currencyFormatter('bn-BD', 2), whole: currencyFormatter('bn-BD', 0) },
}

/** Formats poisha as BDT, e.g. 123456750 → "৳12,34,567.50". */
export function formatBDT(poisha: number, options: { whole?: boolean; signed?: boolean } = {}, language: keyof typeof formatters = 'en'): string {
  const value = poisha / 100
  const text = formatters[language][options.whole ? 'whole' : 'decimal'].format(Math.abs(value))
  if (value < 0) return `−${text}`
  if (options.signed && value > 0) return `+${text}`
  return text
}

/**
 * Parses user input such as "1,250", "99.5" or "৳ 40" into poisha.
 * Returns null for anything that is not a positive amount with at most two decimals.
 */
export function parseAmountToPoisha(input: string): number | null {
  const cleaned = input.replace(/[০-৯]/g, digit => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
    .replace(/[৳,\s]/g, '').replace(/^BDT/i, '')
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null
  const [whole, fraction = ''] = cleaned.split('.')
  const poisha = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(poisha) || poisha <= 0 || poisha > MAX_AMOUNT_POISHA) return null
  return poisha
}

/** Converts poisha to an editable string without grouping, e.g. 125050 → "1250.50". */
export function poishaToInput(poisha: number): string {
  const whole = Math.trunc(poisha / 100)
  const fraction = poisha % 100
  return fraction ? `${whole}.${String(fraction).padStart(2, '0')}` : String(whole)
}

/** Like parseAmountToPoisha, but allows zero and a leading minus sign (opening balances). */
export function parseSignedAmountToPoisha(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '' || trimmed === '0' || trimmed === '০') return 0
  const negative = trimmed.startsWith('-')
  const value = parseAmountToPoisha(negative ? trimmed.slice(1) : trimmed)
  return value === null ? null : negative ? -value : value
}
