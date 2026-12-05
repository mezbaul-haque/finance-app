import { useI18n } from '../app/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { Bootstrap, Category, Kind, Transaction, TransactionResult, Transfer, TransferResult } from '../lib/api-types'
import { todayIn } from '../lib/dates'
import { parseAmountToPoisha } from '../lib/money'
import { api, ApiError, errorMessage } from '../app/api'
import { useStore } from '../app/store'
import { markAmountReady, startSave } from '../app/perf'
import { Button } from './ui'
import { useTransferTitle } from './transferTitle'

type Mode = Kind | 'transfer'

const CHIP_COUNT = 6
const newRequestId = () => crypto.randomUUID()

const DEFAULT_ORDER = ['Food', 'Groceries', 'Transport', 'Shopping', 'Utilities', 'Mobile & internet', 'Health', 'Family', 'Salary', 'Freelance']
const defaultRank = (name: string) => {
  const index = DEFAULT_ORDER.indexOf(name)
  return index < 0 ? DEFAULT_ORDER.length : index
}

/** Most-used categories (last 90 days) first; ties keep a sensible everyday order. */
function rankCategories(categories: Category[], kind: Kind): Category[] {
  return categories
    .filter(category => category.kind === kind && !category.isArchived)
    .sort((a, b) => b.recentUses - a.recentUses || defaultRank(a.name) - defaultRank(b.name) || a.name.localeCompare(b.name))
}

export function QuickEntry({ data }: { data: Bootstrap | null }) {
  const { t, date: formatDisplayDate, money: formatBDT, report, categoryLabel, accountLabel } = useI18n()
  const store = useStore()
  const amountRef = useRef<HTMLInputElement>(null)
  const savingRef = useRef(false)
  const [kind, setKind] = useState<Mode>('expense')
  const [amount, setAmount] = useState('')
  const [categoryId, setCategoryId] = useState<string | null>(null)
  const [accountChoice, setAccountChoice] = useState<string | null>(null)
  const [toChoice, setToChoice] = useState<string | null>(null)
  const [date, setDate] = useState<string | null>(null)
  const [merchant, setMerchant] = useState('')
  const [note, setNote] = useState('')
  const [showDetails, setShowDetails] = useState(false)
  // One id per intended entry. Retries reuse it, so the server stores the entry once.
  const [requestId, setRequestId] = useState(newRequestId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null)
  const [saved, setSaved] = useState<{ transaction: Transaction } | { transfer: Transfer } | null>(null)
  const [undoing, setUndoing] = useState(false)

  useEffect(() => {
    markAmountReady()
  }, [])

  const today = data?.today ?? todayIn()
  const activeAccounts = useMemo(() => data?.accounts.filter(account => !account.isArchived) ?? [], [data])
  const accountId = accountChoice && activeAccounts.some(account => account.id === accountChoice)
    ? accountChoice
    : activeAccounts.find(account => account.id === data?.settings.lastAccountId)?.id ?? activeAccounts[0]?.id ?? ''
  // A transfer goes to a different account; default to the first other active one.
  const toAccountId = toChoice && toChoice !== accountId && activeAccounts.some(account => account.id === toChoice)
    ? toChoice
    : activeAccounts.find(account => account.id !== accountId)?.id ?? ''
  const occurredOn = date ?? today
  const isTransfer = kind === 'transfer'
  const transferTitle = useTransferTitle(data?.accounts ?? [])

  const ranked = useMemo(() => (data && kind !== 'transfer' ? rankCategories(data.categories, kind) : []), [data, kind])
  const chips = ranked.slice(0, CHIP_COUNT)
  const selected = ranked.find(category => category.id === categoryId)
  if (selected && !chips.includes(selected)) chips[chips.length - 1] = selected

  const amountPoisha = parseAmountToPoisha(amount)
  const amountInvalid = amount.trim() !== '' && amountPoisha === null

  const changeKind = (next: Mode) => {
    if (next === kind) return
    setKind(next)
    setCategoryId(null)
    setError(null)
  }

  const resetAfterSave = () => {
    setAmount('')
    setMerchant('')
    setNote('')
    setCategoryId(null)
    setShowDetails(false)
    setRequestId(newRequestId())
    amountRef.current?.focus()
  }

  function showSaveError(cause: unknown) {
    if (cause instanceof ApiError && cause.code === 'request_id_reused') {
      setRequestId(newRequestId())
      setError({ message: 'An earlier attempt was already saved with different details. Check Recent before saving again.', retryable: false })
    } else {
      const retryable = cause instanceof ApiError && (cause.isNetwork || cause.status >= 500)
      setError({ message: errorMessage(cause), retryable })
    }
  }

  async function saveTransfer(amountPoisha: number) {
    if (!toAccountId) {
      setError({ message: 'Add a second account in Settings to move money between accounts.', retryable: false })
      return
    }
    savingRef.current = true
    setSaving(true)
    setError(null)
    setSaved(null)
    try {
      const result = await api<TransferResult>('POST', '/api/transfers', {
        clientRequestId: requestId, fromAccountId: accountId, toAccountId, amountPoisha, occurredOn, note: note.trim() || null,
      })
      store.transferSaved(result)
      setSaved({ transfer: result.transfer })
      resetAfterSave()
    } catch (cause) {
      showSaveError(cause)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function save(event?: FormEvent) {
    event?.preventDefault()
    if (savingRef.current || !data) return
    if (amountPoisha === null) {
      setError({ message: 'Enter an amount, like 250 or 99.50.', retryable: false })
      amountRef.current?.focus()
      return
    }
    if (!accountId) {
      setError({ message: 'Add an account in Settings first.', retryable: false })
      return
    }
    if (kind === 'transfer') return saveTransfer(amountPoisha)
    if (!categoryId) {
      setError({ message: 'Choose a category.', retryable: false })
      return
    }
    savingRef.current = true
    setSaving(true)
    setError(null)
    setSaved(null)
    const confirmed = startSave()
    try {
      const result = await api<TransactionResult>('POST', '/api/transactions', {
        clientRequestId: requestId, kind, amountPoisha, occurredOn, accountId, categoryId,
        merchant: merchant.trim() || null, note: note.trim() || null,
      })
      confirmed()
      store.transactionSaved(result)
      setSaved({ transaction: result.transaction })
      resetAfterSave()
    } catch (cause) {
      showSaveError(cause)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function undo() {
    if (!saved || undoing) return
    setUndoing(true)
    try {
      if ('transfer' in saved) store.transferDeleted(await api('DELETE', `/api/transfers/${saved.transfer.id}`))
      else store.transactionDeleted(await api('DELETE', `/api/transactions/${saved.transaction.id}`))
      setSaved(null)
    } catch (cause) {
      setError({ message: errorMessage(cause), retryable: false })
    } finally {
      setUndoing(false)
    }
  }

  const savedText = !saved ? '' : 'transfer' in saved
    ? `${t('Moved')} ${formatBDT(saved.transfer.amountPoisha)} · ${transferTitle(saved.transfer)}`
    : (() => {
        const category = data?.categories.find(item => item.id === saved.transaction.categoryId)
        return `${t('Saved')} ${formatBDT(saved.transaction.amountPoisha)}${category ? ` · ${categoryLabel(category)}` : ''}`
      })()

  return (
    <form onSubmit={save} aria-label={t('Record a transaction')} className="rounded-3xl bg-forest p-4 text-white shadow-sm sm:p-5" noValidate>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label={t('Type')} className="inline-flex rounded-full bg-white/10 p-1">
          {(['expense', 'income', 'transfer'] as const).map(option => (
            <button key={option} type="button" role="radio" aria-checked={kind === option} onClick={() => changeKind(option)}
              className={`min-h-9 rounded-full px-2.5 text-sm sm:px-4 font-semibold capitalize transition-colors ${kind === option ? 'bg-accent text-forest' : 'text-white/80 hover:text-white'}`}>
              {t(option)}
            </button>
          ))}
        </div>
        <label className="relative flex min-h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-sm">
          <span className="sr-only">{t('Date')}</span>
          <span aria-hidden="true">{formatDisplayDate(occurredOn, today)}</span>
          <input type="date" value={occurredOn} max="2999-12-31" onChange={event => event.target.value && setDate(event.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0" aria-label={t('Date, {date}', { date: formatDisplayDate(occurredOn, today) })} />
        </label>
      </div>

      <label htmlFor="amount" className="sr-only">{t('Amount in taka')}</label>
      <div className="flex items-baseline gap-2 border-b-2 border-white/25 pb-1 focus-within:border-accent">
        <span className="font-serif text-4xl text-white/70" aria-hidden="true">৳</span>
        <input id="amount" ref={amountRef} value={amount} onChange={event => { setAmount(event.target.value); setError(null) }}
          inputMode="decimal" autoComplete="off" enterKeyHint="done" placeholder="0" autoFocus aria-invalid={amountInvalid}
          className="tabular w-full min-w-0 bg-transparent text-5xl! font-semibold tracking-tight text-white placeholder:text-white/30 focus:outline-none focus-visible:outline-none" />
      </div>
      {amountInvalid && <p className="mt-1 text-sm text-accent">{t('Use numbers with up to two decimals.')}</p>}

      {!isTransfer && <fieldset className="mt-4">
        <legend className="mb-2 text-xs font-bold tracking-[.12em] text-white/60 uppercase">{t('Category')}</legend>
        <div className="flex flex-wrap gap-2">
          {data ? chips.map(category => (
            <button key={category.id} type="button" aria-pressed={categoryId === category.id} onClick={() => { setCategoryId(category.id); setError(null) }}
              className={`flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-colors ${categoryId === category.id ? 'border-accent bg-accent text-forest' : 'border-white/20 bg-white/5 text-white hover:bg-white/10'}`}>
              <span className="size-2.5 rounded-full" style={{ background: category.color }} aria-hidden="true" />
              {categoryLabel(category)}
            </button>
          )) : Array.from({ length: 4 }, (_, index) => <span key={index} className="h-10 w-24 animate-pulse rounded-full bg-white/10" />)}
          {data && ranked.length > CHIP_COUNT && (
            <select aria-label={t('More categories')} value={chips.some(chip => chip.id === categoryId) ? '' : categoryId ?? ''} onChange={event => event.target.value && setCategoryId(event.target.value)}
              className="min-h-10 rounded-full border border-white/20 bg-white/5 px-3 text-sm! font-semibold text-white">
              <option value="" className="text-ink">{t('More…')}</option>
              {ranked.slice(CHIP_COUNT).map(category => <option key={category.id} value={category.id} className="text-ink">{categoryLabel(category)}</option>)}
            </select>
          )}
        </div>
      </fieldset>}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="text-white/70">{kind === 'expense' ? t('Paid from') : kind === 'income' ? t('Received into') : t('From account')}</span>
          <select value={accountId} onChange={event => setAccountChoice(event.target.value)} disabled={!data}
            className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-3 text-white">
            {activeAccounts.map(account => <option key={account.id} value={account.id} className="text-ink">{accountLabel(account)}</option>)}
          </select>
        </label>
        {isTransfer && (
          <label className="grid gap-1 text-sm">
            <span className="text-white/70">{t('To account')}</span>
            <select value={toAccountId} onChange={event => setToChoice(event.target.value)} disabled={!data}
              className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-3 text-white">
              {activeAccounts.filter(account => account.id !== accountId).map(account => <option key={account.id} value={account.id} className="text-ink">{accountLabel(account)}</option>)}
            </select>
          </label>
        )}
        {isTransfer ? (
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-white/70">{t('Note')}</span>
            <input value={note} onChange={event => setNote(event.target.value)} maxLength={500} autoComplete="off"
              className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-3 text-white placeholder:text-white/40" placeholder={t('Optional')} />
          </label>
        ) : showDetails ? (
          <label className="grid gap-1 text-sm">
            <span className="text-white/70">{kind === 'expense' ? t('Where / what') : t('From')}</span>
            <input value={merchant} onChange={event => setMerchant(event.target.value)} maxLength={120} autoComplete="off"
              className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-3 text-white placeholder:text-white/40" placeholder={t('Optional')} />
          </label>
        ) : (
          <button type="button" onClick={() => setShowDetails(true)} className="min-h-11 self-end rounded-xl border border-dashed border-white/25 px-3 text-left text-sm text-white/75 hover:text-white">
            {t('+ Add place or note')}
          </button>
        )}
        {!isTransfer && showDetails && (
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-white/70">{t('Note')}</span>
            <input value={note} onChange={event => setNote(event.target.value)} maxLength={500} autoComplete="off"
              className="min-h-11 rounded-xl border border-white/20 bg-white/5 px-3 text-white placeholder:text-white/40" placeholder={t('Optional')} />
          </label>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-xl bg-white px-3 py-2.5 text-sm text-danger">
          {error.retryable ? t('Not saved yet. {error} Retrying is safe: it won’t create a duplicate.', { error: report(error.message) }) : report(error.message)}
        </div>
      )}

      <Button type="submit" variant="primary" size="lg" disabled={saving || !data} aria-busy={saving}
        className="mt-4 w-full bg-accent! text-forest! hover:brightness-95 disabled:opacity-70">
        {saving ? t('Saving…') : error?.retryable ? t('Retry save') : t(kind === 'expense' ? 'Save expense' : kind === 'income' ? 'Save income' : 'Save transfer')}
      </Button>

      <div aria-live="polite" className="min-h-0">
        {saved && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-white/10 px-3 py-2 text-sm">
            <span>{savedText}</span>
            <button type="button" onClick={undo} disabled={undoing} className="font-semibold text-accent underline underline-offset-2">{undoing ? t('Undoing…') : t('Undo')}</button>
          </div>
        )}
      </div>
    </form>
  )
}
