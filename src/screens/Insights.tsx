import { useI18n } from '../app/i18n'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { CategoryMonth, MonthInsights } from '../lib/api-types'
import { addMonthsToMonth, monthOf } from '../lib/dates'
import { budgetState } from '../lib/monthlyInsights'
import type { BudgetState } from '../lib/monthlyInsights'
import { parseAmountToPoisha, poishaToInput } from '../lib/money'
import { api, errorMessage } from '../app/api'
import { useData, useStore } from '../app/store'
import { Button, Card, Money, Notice, PageTitle, Spinner } from '../components/ui'

// Recharts is only downloaded when charts are shown.
const Charts = lazy(() => import('../components/InsightCharts'))

const STATE_TEXT: Record<BudgetState, string> = { none: 'No budget', ok: 'On track', near: 'Near limit', reached: 'Reached', over: 'Over budget' }
const STATE_STYLE: Record<BudgetState, string> = { none: 'text-muted', ok: 'text-good', near: 'text-warn', reached: 'text-danger', over: 'text-danger' }

export default function Insights() {
  const { t, month: formatMonth, report } = useI18n()
  const data = useData()
  const [month, setMonth] = useState(monthOf(data.today))
  const [insights, setInsights] = useState<MonthInsights | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    api<MonthInsights>('GET', `/api/insights?month=${month}`)
      .then(result => { if (active) { setInsights(result); setError('') } })
      .catch(cause => { if (active) setError(errorMessage(cause)) })
    return () => { active = false }
  }, [month, attempt])

  const current = insights?.month === month ? insights : null

  return (
    <>
      <PageTitle title={t('Insights')} eyebrow={formatMonth(month)} />
      <div className="mb-4 flex items-center gap-2">
        <button type="button" className="grid size-11 place-items-center rounded-xl border border-line bg-card" aria-label={t('Previous month')} onClick={() => setMonth(addMonthsToMonth(month, -1))}>‹</button>
        <label className="sr-only" htmlFor="insights-month">{t('Month')}</label>
        <input id="insights-month" type="month" className="field max-w-48" value={month} onChange={event => event.target.value && setMonth(event.target.value)} />
        <button type="button" className="grid size-11 place-items-center rounded-xl border border-line bg-card" aria-label={t('Next month')} onClick={() => setMonth(addMonthsToMonth(month, 1))}>›</button>
      </div>
      {error && <Notice kind="error" className="mb-4">{report(error)} <button type="button" className="font-semibold underline" onClick={() => setAttempt(value => value + 1)}>{t('Retry')}</button></Notice>}
      {!current ? (!error && <Spinner label={t('Loading insights…')} />) : <MonthView insights={current} onChange={setInsights} />}
    </>
  )
}

function MonthView({ insights, onChange }: { insights: MonthInsights; onChange: (next: MonthInsights) => void }) {
  const { t, month: formatMonth, report, categoryLabel } = useI18n()
  const data = useData()
  const store = useStore()
  const [copyResult, setCopyResult] = useState<number | string | null>(null)
  const names = new Map(data.categories.map(category => [category.id, category]))
  const { totals } = insights
  const net = totals.incomePoisha - totals.spendingPoisha
  const rows = insights.categoryMonths.filter(row => row.spentPoisha > 0 || row.budgetPoisha || !names.get(row.categoryId)?.isArchived)
  const visibleRows = [...rows].sort((a, b) => b.spentPoisha - a.spentPoisha || (b.budgetPoisha ?? 0) - (a.budgetPoisha ?? 0))
  const uncategorised = totals.spendingPoisha - rows.reduce((sum, row) => sum + row.spentPoisha, 0)
  const hasBudgets = rows.some(row => row.budgetPoisha)

  const updateRow = (item: CategoryMonth) => {
    onChange({ ...insights, categoryMonths: insights.categoryMonths.map(row => (row.categoryId === item.categoryId ? item : row)) })
    store.categoryMonthChanged(item)
  }

  async function copyPrevious() {
    setCopyResult(null)
    try {
      const result = await api<{ copied: number; categoryMonths: CategoryMonth[] }>('POST', '/api/budgets/copy-previous', { month: insights.month })
      onChange({ ...insights, categoryMonths: result.categoryMonths })
      result.categoryMonths.forEach(store.categoryMonthChanged)
      setCopyResult(result.copied)
    } catch (cause) {
      setCopyResult(errorMessage(cause))
    }
  }

  return (
    <div className="grid gap-4">
      <dl className="grid grid-cols-3 gap-2">
        {[[t('Income'), totals.incomePoisha, ''], [t('Spending'), totals.spendingPoisha, ''], [t('Net'), net, net < 0 ? 'text-danger' : 'text-good']].map(([label, value, style]) => (
          <div key={label as string} className="rounded-2xl border border-line bg-card px-3 py-3">
            <dt className="text-xs text-muted sm:text-sm">{label}</dt>
            <dd className={`mt-1 text-base font-bold sm:text-xl ${style}`}><Money poisha={value as number} whole /></dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted">{t('From recorded transactions in {month}. Account opening balances are not counted as income. Budgets apply to this month only.', { month: formatMonth(insights.month) })}</p>

      <Card aria-labelledby="budgets-title">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="budgets-title" className="font-bold">{t('Spending by category')}</h2>
          <Button size="sm" variant="ghost" onClick={copyPrevious}>{t('Copy last month’s budgets')}</Button>
        </div>
        {copyResult !== null && <Notice className="mb-3">{typeof copyResult === 'string' ? report(copyResult) : copyResult === 0
          ? t('There were no new budgets to copy from last month.')
          : t(copyResult === 1 ? 'Copied {count} budget from {month}.' : 'Copied {count} budgets from {month}.', {
            count: copyResult, month: formatMonth(addMonthsToMonth(insights.month, -1)),
          })}</Notice>}
        {!hasBudgets && <p className="mb-3 text-sm text-muted">{t('No budgets for this month yet. Tap “Set budget” on a category, or copy last month’s.')}</p>}
        <ul className="grid grid-cols-1 gap-1">
          {visibleRows.map(row => {
            const category = names.get(row.categoryId)
            return <BudgetRow key={row.categoryId} row={row} name={category ? categoryLabel(category) : t('Category')} color={category?.color ?? '#64748b'} onChange={updateRow} />
          })}
          {uncategorised > 0 && <li className="flex justify-between px-1 py-2 text-sm"><span>{t('Uncategorised')}</span><Money poisha={uncategorised} /></li>}
        </ul>
      </Card>

      {totals.expenseCount > 0 ? (
        <Suspense fallback={<Spinner label={t('Loading charts…')} />}>
          <Charts insights={insights} names={names} />
        </Suspense>
      ) : <Card><p className="text-muted">{t('No expenses recorded in {month}, so there’s nothing to chart yet.', { month: formatMonth(insights.month) })}</p></Card>}
    </div>
  )
}

function BudgetRow({ row, name, color, onChange }: { row: CategoryMonth; name: string; color: string; onChange: (row: CategoryMonth) => void }) {
  const { t, money: formatBDT, report } = useI18n()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(row.budgetPoisha ? poishaToInput(row.budgetPoisha) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const state = budgetState(row.spentPoisha, row.budgetPoisha)
  const percent = row.budgetPoisha ? Math.min(100, (row.spentPoisha / row.budgetPoisha) * 100) : 0

  async function save(event: FormEvent) {
    event.preventDefault()
    const amountPoisha = parseAmountToPoisha(value)
    if (amountPoisha === null) return setError('Enter a positive amount.')
    setBusy(true)
    setError('')
    try {
      onChange((await api<{ categoryMonth: CategoryMonth }>('PUT', '/api/budgets', { month: row.month, categoryId: row.categoryId, amountPoisha })).categoryMonth)
      setEditing(false)
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  async function remove() {
    setBusy(true)
    setError('')
    try {
      onChange((await api<{ categoryMonth: CategoryMonth }>('DELETE', `/api/budgets/${row.month}/${row.categoryId}`)).categoryMonth)
      setValue('')
      setEditing(false)
    } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  return (
    <li className="min-w-0 rounded-xl px-1 py-2">
      <div className="flex items-center gap-2">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
        <span className="tabular shrink-0 text-sm whitespace-nowrap">
          {formatBDT(row.spentPoisha, { whole: true })}
          {row.budgetPoisha ? <span className="text-muted"> / {formatBDT(row.budgetPoisha, { whole: true })}</span> : null}
        </span>
        <button type="button" className="min-h-9 shrink-0 rounded-lg px-2 text-sm font-semibold whitespace-nowrap text-brand hover:bg-brand-soft" onClick={() => setEditing(value => !value)} aria-expanded={editing}
          aria-label={t(row.budgetPoisha ? 'Edit for {name}' : 'Set budget for {name}', { name })}>
          {row.budgetPoisha ? t('Edit') : t('Set budget')}
        </button>
      </div>
      {row.budgetPoisha ? (
        <div className="mt-1.5 flex items-center gap-2 pl-4.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label={t('{name} budget used', { name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
            <div className={`h-full rounded-full ${state === 'ok' ? 'bg-brand' : state === 'near' ? 'bg-warn' : 'bg-danger'}`} style={{ width: `${percent}%` }} />
          </div>
          <span className={`w-24 text-right text-xs font-semibold ${STATE_STYLE[state]}`}>{t(STATE_TEXT[state])}</span>
        </div>
      ) : null}
      {editing && (
        <form onSubmit={save} className="mt-2 flex flex-wrap items-center gap-2 pl-4.5">
          <label className="sr-only" htmlFor={`budget-${row.categoryId}`}>{t('Monthly budget for {name} in taka', { name })}</label>
          <input id={`budget-${row.categoryId}`} className="field max-w-40" inputMode="decimal" placeholder={t('Amount (৳)')} value={value} onChange={event => setValue(event.target.value)} autoFocus />
          <Button type="submit" size="sm" variant="primary" disabled={busy}>{t('Save')}</Button>
          {row.budgetPoisha ? <Button size="sm" variant="danger" onClick={remove} disabled={busy}>{t('Remove')}</Button> : null}
          {error && <p className="w-full text-sm text-danger" role="alert">{report(error)}</p>}
        </form>
      )}
    </li>
  )
}
