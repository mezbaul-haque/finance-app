import { useI18n } from '../app/i18n'
import { useCallback, useEffect, useState } from 'react'
import type { DeleteResult, Kind, Transaction, TransactionPage, TransactionResult } from '../lib/api-types'
import { addMonthsToMonth, monthOf } from '../lib/dates'
import { api, errorMessage } from '../app/api'
import { useData, useStore } from '../app/store'
import { TransactionEditor, TransactionRow } from '../components/Transactions'
import { Button, Card, EmptyState, Notice, PageTitle } from '../components/ui'

type Filters = { month: string; kind: '' | Kind; categoryId: string; accountId: string; q: string }

export default function Activity() {
  const { t, number, month: formatMonth, money: formatBDT, report, categoryLabel, accountLabel } = useI18n()
  const data = useData()
  const store = useStore()
  const [filters, setFilters] = useState<Filters>({ month: monthOf(data.today), kind: '', categoryId: '', accountId: '', q: '' })
  const [query, setQuery] = useState('')
  const key = JSON.stringify(filters)
  const [list, setList] = useState<{ key: string; items: Transaction[]; cursor: string | null; error: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [editing, setEditing] = useState<Transaction | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setFilters(current => (current.q === query.trim() ? current : { ...current, q: query.trim() })), 300)
    return () => clearTimeout(timer)
  }, [query])

  const fetchPage = useCallback((after: string | null) => {
    const params = new URLSearchParams({ limit: '50' })
    for (const [name, value] of Object.entries(JSON.parse(key) as Filters)) if (value) params.set(name, value)
    if (after) params.set('cursor', after)
    return api<TransactionPage>('GET', `/api/transactions?${params}`)
  }, [key])

  useEffect(() => {
    let active = true
    fetchPage(null)
      .then(page => { if (active) setList({ key, items: page.transactions, cursor: page.nextCursor, error: '' }) })
      .catch(cause => { if (active) setList({ key, items: [], cursor: null, error: errorMessage(cause) }) })
    return () => { active = false }
  }, [fetchPage, key, attempt])

  const current = list?.key === key ? list : null
  const items = current?.items ?? []
  const cursor = current?.cursor ?? null
  const error = current?.error ?? ''
  const loading = !current || loadingMore
  const setItems = (update: (items: Transaction[]) => Transaction[]) => setList(state => state && { ...state, items: update(state.items) })

  async function loadMore() {
    if (!cursor) return
    setLoadingMore(true)
    try {
      const page = await fetchPage(cursor)
      setList(state => state && { ...state, items: [...state.items, ...page.transactions], cursor: page.nextCursor })
    } catch (cause) {
      setList(state => state && { ...state, error: errorMessage(cause) })
    } finally {
      setLoadingMore(false)
    }
  }

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters(current => ({ ...current, [key]: value, ...(key === 'kind' ? { categoryId: '' } : {}) }))
  const total = items.reduce((sum, item) => sum + (item.kind === 'income' ? item.amountPoisha : -item.amountPoisha), 0)

  const onSaved = (result: TransactionResult) => {
    store.transactionSaved(result)
    setItems(current => current.map(item => (item.id === result.transaction.id ? result.transaction : item)))
  }
  const onDeleted = (result: DeleteResult) => {
    store.transactionDeleted(result)
    setItems(current => current.filter(item => item.id !== result.id))
  }

  return (
    <>
      <PageTitle title={t('Activity')} eyebrow={filters.month ? formatMonth(filters.month) : t('All time')} />
      <Card className="mb-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="flex items-center gap-1 sm:col-span-2 lg:col-span-1">
            <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl border border-line" aria-label={t('Previous month')} onClick={() => set('month', addMonthsToMonth(filters.month || monthOf(data.today), -1))}>‹</button>
            <label className="sr-only" htmlFor="activity-month">{t('Month')}</label>
            <input id="activity-month" type="month" className="field min-w-0 flex-1" value={filters.month} onChange={event => set('month', event.target.value)} />
            <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl border border-line" aria-label={t('Next month')} onClick={() => set('month', addMonthsToMonth(filters.month || monthOf(data.today), 1))}>›</button>
          </div>
          <label className="sr-only" htmlFor="activity-kind">{t('Type')}</label>
          <select id="activity-kind" className="field" value={filters.kind} onChange={event => set('kind', event.target.value as Filters['kind'])}>
            <option value="">{t('Income and expenses')}</option>
            <option value="expense">{t('Expenses')}</option>
            <option value="income">{t('Income')}</option>
          </select>
          <label className="sr-only" htmlFor="activity-category">{t('Category')}</label>
          <select id="activity-category" className="field" value={filters.categoryId} onChange={event => set('categoryId', event.target.value)}>
            <option value="">{t('All categories')}</option>
            {data.categories.filter(category => !filters.kind || category.kind === filters.kind).map(category => <option key={category.id} value={category.id}>{categoryLabel(category)}</option>)}
          </select>
          <label className="sr-only" htmlFor="activity-account">{t('Account')}</label>
          <select id="activity-account" className="field" value={filters.accountId} onChange={event => set('accountId', event.target.value)}>
            <option value="">{t('All accounts')}</option>
            {data.accounts.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
          </select>
          <label className="sr-only" htmlFor="activity-search">{t('Search place or note')}</label>
          <input id="activity-search" type="search" className="field" placeholder={t('Search place or note')} value={query} onChange={event => setQuery(event.target.value)} />
        </div>
        {filters.month && <button type="button" className="mt-3 text-sm font-semibold text-brand underline" onClick={() => set('month', '')}>{t('Show all months')}</button>}
      </Card>

      <Card aria-label={t('Transactions')}>
        {error && <Notice kind="error" className="mb-3">{report(error)} <button type="button" className="font-semibold underline" onClick={() => { setList(null); setAttempt(value => value + 1) }}>{t('Retry')}</button></Notice>}
        {items.length > 0 && (
          <p className="mb-2 text-sm text-muted">{t('{count} shown · net', { count: `${number(items.length)}${cursor ? '+' : ''}` })} <span className="tabular font-semibold text-ink">{formatBDT(total, { signed: true })}</span></p>
        )}
        {items.length ? (
          <ul className="-mx-2 divide-y divide-line/70">
            {items.map(item => <TransactionRow key={item.id} transaction={item} categories={data.categories} accounts={data.accounts} today={data.today} onSelect={setEditing} />)}
          </ul>
        ) : !loading && !error ? <EmptyState>{t('No transactions match these filters.')}</EmptyState> : null}
        {loading && <p role="status" className="py-4 text-center text-muted">{t('Loading…')}</p>}
        {cursor && !loading && <Button className="mt-3 w-full" onClick={() => void loadMore()}>{t('Load more')}</Button>}
      </Card>
      <TransactionEditor transaction={editing} categories={data.categories} accounts={data.accounts} onClose={() => setEditing(null)} onSaved={onSaved} onDeleted={onDeleted} />
    </>
  )
}
