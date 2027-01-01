import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { formatDisplayDate, formatMonth } from '../lib/dates'
import { formatBDT } from '../lib/money'
import { DEFAULT_CATEGORIES } from '../lib/default-categories'
import type { Account, Category } from '../lib/api-types'
import { bangla } from './bn'

type Language = 'en' | 'bn'
type Values = Record<string, string | number>
const STORAGE_KEY = 'finance-language'

const localeFor = (language: Language) => language === 'bn' ? 'bn-BD' : 'en-GB'

const reportPatterns = [
  [/^Only (\d+) complete months? of history (?:is|are) recorded; averages use (\d+) when available\.$/, 'Only {count} complete months of history are recorded; averages use {total} when available.', ['count', 'total']],
  [/^No transactions are recorded for ([\d, -]+); those months are left out of the averages\.$/, 'No transactions are recorded for {months}; those months are left out of the averages.', ['months']],
  [/^Bills due within (\d+) days \(by (\d{4}-\d{2}-\d{2})\) are reserved before the purchase\.$/, 'Bills due within {days} days (by {date}) are reserved before the purchase.', ['days', 'date']],
  [/^Monthly averages use up to (\d+) recent complete months that have records; the current month is excluded\.$/, 'Monthly averages use up to {count} recent complete months that have records; the current month is excluded.', ['count']],
  [/^Request failed \((\d+)\)\.$/, 'Request failed ({status}).', ['status']],
  [/^(৳[\d,]+) is held as minimum balances your banks require and isn’t counted\.$/, '{amount} is held as minimum balances your banks require and isn’t counted.', ['amount']],
  [/^(৳[\d,]+) in restricted accounts isn’t counted\. Tick an account if this shop accepts it\.$/, '{amount} in restricted accounts isn’t counted. Tick an account if this shop accepts it.', ['amount']],
  [/^(৳[\d,]+) from restricted accounts is counted because you said this shop accepts it\.$/, '{amount} from restricted accounts is counted because you said this shop accepts it.', ['amount']],
  [/^(৳[\d,]+) you owe \(such as credit card balances\) is subtracted from available funds\.$/, '{amount} you owe (such as credit card balances) is subtracted from available funds.', ['amount']],
] as const

function createI18n(language: Language) {
  const locale = localeFor(language)
  const number = (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options).format(value)
  const date = (value: string, today?: string) => t(formatDisplayDate(value, today, locale))
  const dateTime = (value: Date) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(value)
  const time = (value: Date) => new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(value)
  const month = (value: string) => formatMonth(value, locale)
  const money = (poisha: number, options?: Parameters<typeof formatBDT>[1]) => formatBDT(poisha, options, language)
  const categoryLabel = (category: Category) => DEFAULT_CATEGORIES.some(([name, kind]) =>
    category.name === name && category.kind === kind) ? t(category.name) : category.name
  const accountLabel = (account: Account) => account.kind === 'cash' && account.name === 'Cash' ? t('Cash') : account.name

  function t(source: string, values?: Values): string {
    const translated = language === 'bn' && Object.hasOwn(bangla, source) ? bangla[source] : source
    return values ? translated.replace(/\{(\w+)\}/g, (placeholder, key: string) => {
      const value = values[key]
      return typeof value === 'number' ? number(value) : value ?? placeholder
    }) : translated
  }

  function report(source: string): string {
    if (language === 'en') return source
    for (const [pattern, message, keys] of reportPatterns) {
      const match = pattern.exec(source)
      if (match) {
        const values = Object.fromEntries(keys.map((key, index) => {
          const value = match[index + 1]
          if (key === 'amount') return [key, money(Number(value.replace(/[৳,]/g, '')) * 100, { whole: true })]
          return [key, key === 'date' ? date(value) : key === 'months' ? value.split(', ').map(month).join(', ') : Number(value)]
        }))
        return t(message, values)
      }
    }
    return t(source)
  }

  return { language, t, number, date, dateTime, time, month, money, report, categoryLabel, accountLabel }
}

const LanguageContext = createContext<(ReturnType<typeof createI18n> & { setLanguage: (language: Language) => void }) | null>(null)

function preferredLanguage(): Language {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'bn' ? 'bn' : 'en'
  } catch {
    return 'en'
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(preferredLanguage)

  useEffect(() => {
    document.documentElement.lang = language
    try { localStorage.setItem(STORAGE_KEY, language) } catch { /* In-memory preference still works. */ }
  }, [language])

  const value = useMemo(() => ({ ...createI18n(language), setLanguage }), [language])
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

// eslint-disable-next-line react/only-export-components
export function useI18n() {
  const value = useContext(LanguageContext)
  if (!value) throw new Error('useI18n must be used inside LanguageProvider')
  return value
}

export function LanguageButton({ className = '' }: { className?: string }) {
  const { language, setLanguage, t } = useI18n()
  const next = language === 'en' ? 'bn' : 'en'
  const label = next === 'bn' ? 'বাংলা' : 'English'
  return (
    <button type="button" aria-label={`${label} — ${t(next === 'bn' ? 'Change language to Bangla' : 'Change language to English')}`}
      onClick={() => setLanguage(next)} className={`min-h-11 shrink-0 rounded-xl border border-current/25 px-3 text-sm font-semibold ${className}`}>
      <span lang={next}>{label}</span>
    </button>
  )
}
