import { useI18n } from '../app/i18n'
import { useState } from 'react'
import type { Bootstrap, Transaction, Transfer } from '../lib/api-types'
import { monthOf } from '../lib/dates'
import { budgetState } from '../lib/monthlyInsights'
import { QuickEntry } from '../components/QuickEntry'
import { CardsPanel } from '../components/CardsPanel'
import { TipCard } from '../components/TipCard'
import { TransactionEditor, TransactionRow } from '../components/Transactions'
import { TransferEditor, TransferRow } from '../components/Transfers'
import { Card, EmptyState, Money } from '../components/ui'
import { Link } from '../app/Link'
import { useStore } from '../app/store'

export default function Home({ data }: { data: Bootstrap | null }) {
  const { t } = useI18n()
  return (
    <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start">
      <div className="grid min-w-0 gap-4">
        <h1 className="sr-only">{t('Record and review')}</h1>
        <QuickEntry data={data} />
        {data && data.dueReviewCount > 0 && (
          <Link to="/plan" className="flex items-center justify-between rounded-2xl border border-warn/30 bg-warn-soft px-4 py-3 font-semibold text-warn">
            <span>{t(data.dueReviewCount === 1 ? '{count} recurring entry to review' : '{count} recurring entries to review', { count: data.dueReviewCount })}</span>
            <span aria-hidden="true">→</span>
          </Link>
        )}
        {data && <MonthCard data={data} />}
        {data && <CardsPanel data={data} />}
        {data && <TipCard data={data} />}
      </div>
      {data ? <Recent data={data} /> : <Card><p className="text-muted" role="status">{t('Loading your recent activity…')}</p></Card>}
    </div>
  )
}

function MonthCard({ data }: { data: Bootstrap }) {
  const { t, month: formatMonth, money: formatBDT, categoryLabel } = useI18n()
  const month = monthOf(data.today)
  const net = data.month.incomePoisha - data.month.spendingPoisha
  const names = new Map(data.categories.map(category => [category.id, categoryLabel(category)]))
  const alerts = data.categoryMonths
    .map(row => ({ ...row, state: budgetState(row.spentPoisha, row.budgetPoisha) }))
    .filter(row => row.state === 'near' || row.state === 'reached' || row.state === 'over')
  const budgeted = data.categoryMonths.filter(row => row.budgetPoisha)
  const budgetTotal = budgeted.reduce((sum, row) => sum + (row.budgetPoisha ?? 0), 0)
  const budgetSpent = budgeted.reduce((sum, row) => sum + row.spentPoisha, 0)
  return (
    <Card aria-labelledby="month-title">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id="month-title" className="font-bold">{formatMonth(month)}</h2>
        <Link to="/insights" className="text-sm font-semibold text-brand underline-offset-2 hover:underline">{t('Insights →')}</Link>
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-paper px-2 py-3"><dt className="text-xs text-muted">{t('Spent')}</dt><dd className="mt-1 font-bold"><Money poisha={data.month.spendingPoisha} whole /></dd></div>
        <div className="rounded-xl bg-paper px-2 py-3"><dt className="text-xs text-muted">{t('Income')}</dt><dd className="mt-1 font-bold"><Money poisha={data.month.incomePoisha} whole /></dd></div>
        <div className="rounded-xl bg-paper px-2 py-3"><dt className="text-xs text-muted">{t('Net')}</dt><dd className={`mt-1 font-bold ${net < 0 ? 'text-danger' : ''}`}><Money poisha={net} whole /></dd></div>
      </dl>
      {budgetTotal > 0 && (
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-sm"><span className="text-muted">{t('Budgets used')}</span><span className="tabular">{t('{used} of {total}', { used: formatBDT(budgetSpent, { whole: true }), total: formatBDT(budgetTotal, { whole: true }) })}</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label={t('Budgets used')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round((budgetSpent / budgetTotal) * 100))}>
            <div className={`h-full rounded-full ${budgetSpent > budgetTotal ? 'bg-danger' : 'bg-brand'}`} style={{ width: `${Math.min(100, (budgetSpent / budgetTotal) * 100)}%` }} />
          </div>
        </div>
      )}
      {alerts.length > 0 && (
        <ul className="mt-3 grid gap-1.5 text-sm">
          {alerts.map(row => (
            <li key={row.categoryId} className={`flex justify-between gap-2 rounded-lg px-3 py-2 ${row.state === 'near' ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger'}`}>
              <span className="font-semibold">{names.get(row.categoryId)}</span>
              <span className="tabular">{row.state === 'reached' ? t('Budget reached') : t(row.state === 'over' ? '{amount} over' : '{amount} left', {
                amount: formatBDT(Math.abs(row.spentPoisha - (row.budgetPoisha ?? 0)), { whole: true }),
              })}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function Recent({ data }: { data: Bootstrap }) {
  const { t } = useI18n()
  const store = useStore()
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [editingTransfer, setEditingTransfer] = useState<Transfer | null>(null)
  // Transactions and transfers together, newest first.
  const items = [
    ...data.recent.map(transaction => ({ transaction })),
    ...data.recentTransfers.map(transfer => ({ transfer })),
  ].sort((a, b) => {
    const x = 'transaction' in a ? a.transaction : a.transfer
    const y = 'transaction' in b ? b.transaction : b.transfer
    return y.occurredOn.localeCompare(x.occurredOn) || y.createdAt.localeCompare(x.createdAt) || y.id.localeCompare(x.id)
  }).slice(0, 20)
  return (
    <Card aria-labelledby="recent-title">
      <div className="mb-2 flex items-baseline justify-between">
        <h2 id="recent-title" className="font-bold">{t('Recent')}</h2>
        <Link to="/activity" className="text-sm font-semibold text-brand underline-offset-2 hover:underline">{t('All activity →')}</Link>
      </div>
      {items.length ? (
        <ul className="-mx-2 divide-y divide-line/70">
          {items.map(item => 'transaction' in item
            ? <TransactionRow key={item.transaction.id} transaction={item.transaction} categories={data.categories} accounts={data.accounts} today={data.today} showRecordedTime onSelect={setEditing} />
            : <TransferRow key={item.transfer.id} transfer={item.transfer} accounts={data.accounts} today={data.today} onSelect={setEditingTransfer} />)}
        </ul>
      ) : <EmptyState>{t('Nothing recorded yet. Your first expense will appear here.')}</EmptyState>}
      <TransactionEditor transaction={editing} categories={data.categories} accounts={data.accounts} onClose={() => setEditing(null)}
        onSaved={store.transactionSaved} onDeleted={store.transactionDeleted} />
      <TransferEditor transfer={editingTransfer} accounts={data.accounts} onClose={() => setEditingTransfer(null)}
        onSaved={store.transferSaved} onDeleted={store.transferDeleted} />
    </Card>
  )
}
