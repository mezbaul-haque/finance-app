import { useI18n } from '../app/i18n'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Purchase, PurchaseEvaluation, PurchaseStatus } from '../lib/purchase'
import { parseAmountToPoisha, poishaToInput } from '../lib/money'
import { isValidDate } from '../lib/dates'
import { api, errorMessage } from '../app/api'
import { Link } from '../app/Link'
import { useData } from '../app/store'
import { Button, Card, EmptyState, Field, Money, Notice, PageTitle } from '../components/ui'

const STATUS_STYLE = {
  covered: 'border-good/30 bg-brand-soft text-good',
  uses_buffer: 'border-warn/30 bg-warn-soft text-warn',
  short: 'border-danger/30 bg-danger-soft text-danger',
}
const DECISION_TEXT: Record<PurchaseStatus, string> = { considering: 'Considering', bought: 'Bought', skipped: 'Skipped', deferred: 'Later' }

export default function Decide() {
  const { t, money: formatBDT, date: formatDisplayDate, report, accountLabel } = useI18n()
  const data = useData()
  // A goal's "Check in Decide" arrives with ?title=&price=(poisha)&by=.
  const [prefill] = useState(() => new URLSearchParams(window.location.search))
  const [title, setTitle] = useState(prefill.get('title') ?? '')
  const [price, setPrice] = useState(() => {
    const poisha = Number(prefill.get('price'))
    return Number.isSafeInteger(poisha) && poisha > 0 ? poishaToInput(poisha) : ''
  })
  const [desiredBy, setDesiredBy] = useState(() => (isValidDate(prefill.get('by') ?? '') && prefill.get('by')! >= data.today ? prefill.get('by')! : ''))
  const restrictedAccounts = data.accounts.filter(account => account.isRestricted && !account.isArchived)
  const [usableRestricted, setUsableRestricted] = useState<string[]>([])
  const usable = usableRestricted.filter(id => restrictedAccounts.some(account => account.id === id))
  const [evaluation, setEvaluation] = useState<{ title: string; result: PurchaseEvaluation; pricePoisha: number; desiredBy: string | null; savedId?: string } | null>(null)
  const [purchases, setPurchases] = useState<Purchase[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ purchases: Purchase[] }>('GET', '/api/purchases').then(result => setPurchases(result.purchases)).catch(cause => setError(errorMessage(cause)))
  }, [])

  async function check(event: FormEvent) {
    event.preventDefault()
    const pricePoisha = parseAmountToPoisha(price)
    if (pricePoisha === null) return setError('Enter the price, like 65000.')
    setBusy(true)
    setError('')
    try {
      const result = await api<PurchaseEvaluation>('POST', '/api/purchases/evaluate', { title: title.trim() || undefined, pricePoisha, desiredBy: desiredBy || null, usableRestrictedAccountIds: usable })
      setEvaluation({ title: title.trim() || 'This purchase', result, pricePoisha, desiredBy: desiredBy || null })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  async function revisit(purchase: Purchase) {
    setError('')
    try {
      const query = usable.length ? `?restricted=${usable.join(',')}` : ''
      const result = await api<PurchaseEvaluation>('GET', `/api/purchases/${purchase.id}/evaluation${query}`)
      setEvaluation({ title: purchase.title, result, pricePoisha: purchase.pricePoisha, desiredBy: purchase.desiredBy, savedId: purchase.id })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function saveForLater() {
    if (!evaluation) return
    try {
      const { purchase } = await api<{ purchase: Purchase }>('POST', '/api/purchases', { title: evaluation.title, pricePoisha: evaluation.pricePoisha, desiredBy: evaluation.desiredBy })
      setPurchases(current => [purchase, ...(current ?? [])])
      setEvaluation({ ...evaluation, savedId: purchase.id })
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function setStatus(purchase: Purchase, status: PurchaseStatus) {
    try {
      const result = await api<{ purchase: Purchase }>('PATCH', `/api/purchases/${purchase.id}`, { status })
      setPurchases(current => current?.map(item => (item.id === purchase.id ? result.purchase : item)) ?? null)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function remove(purchase: Purchase) {
    try {
      await api('DELETE', `/api/purchases/${purchase.id}`)
      setPurchases(current => current?.filter(item => item.id !== purchase.id) ?? null)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return (
    <>
      <PageTitle title={t('Should I buy it?')} eyebrow={t('Purchase check')} />
      <p className="mb-4 max-w-2xl text-muted">{t('See how a purchase fits your recorded money, upcoming bills and savings buffer. This is decision support from your own data, not financial advice. The decision stays yours.')}</p>
      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start">
        <div className="grid min-w-0 gap-4">
          <Card>
            <form onSubmit={check} className="grid gap-3" noValidate>
              <Field label={t('What is it?')}>{id => <input id={id} className="field" value={title} maxLength={120} placeholder={t('Fridge, phone, laptop…')} onChange={event => setTitle(event.target.value)} />}</Field>
              <Field label={t('Price (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={price} placeholder="65000" onChange={event => setPrice(event.target.value)} />}</Field>
              <Field label={t('Want it by')} hint={t('Optional. Shows where you’d stand by then if your averages hold.')}>{(id, hint) => <input id={id} aria-describedby={hint} type="date" className="field" min={data.today} value={desiredBy} onChange={event => setDesiredBy(event.target.value)} />}</Field>
              {restrictedAccounts.length > 0 && (
                <fieldset className="grid gap-1.5">
                  <legend className="mb-1 text-sm font-semibold">{t('Does this shop accept any of these?')}</legend>
                  {restrictedAccounts.map(account => (
                    <label key={account.id} className="flex items-start gap-2 text-sm">
                      <input type="checkbox" className="mt-1 size-4" checked={usable.includes(account.id)}
                        onChange={event => setUsableRestricted(current => event.target.checked ? [...current, account.id] : current.filter(id => id !== account.id))} />
                      <span><span className="font-semibold">{accountLabel(account)}</span>{account.restrictionNote && <span className="block text-muted">{account.restrictionNote}</span>}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              {error && <Notice kind="error">{report(error)}</Notice>}
              <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Checking…') : t('Check the impact')}</Button>
            </form>
          </Card>
          {data.settings.savingsBufferPoisha === null && (
            <Notice kind="warn">{t('No savings buffer is set.')} <Link to="/settings" className="font-semibold underline">{t('Set one in Settings')}</Link> {t('so the check protects it.')}</Notice>
          )}
        </div>
        {evaluation ? <Result evaluation={evaluation} today={data.today} onSave={evaluation.savedId ? undefined : saveForLater} /> : (
          <Card><p className="text-muted">{t('Enter an item and price to see what it would leave you with after upcoming bills and your savings buffer.')}</p></Card>
        )}
      </div>

      <Card className="mt-4" aria-labelledby="saved-title">
        <h2 id="saved-title" className="mb-3 font-bold">{t('Saved purchases')}</h2>
        {!purchases ? <p role="status" className="text-muted">{t('Loading…')}</p> : purchases.length ? (
          <ul className="divide-y divide-line/70">
            {purchases.map(purchase => (
              <li key={purchase.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{purchase.title} <span className="tabular font-normal text-muted">· {formatBDT(purchase.pricePoisha, { whole: true })}</span></p>
                  <p className="text-sm text-muted">{t(DECISION_TEXT[purchase.status])}{purchase.desiredBy ? ` · ${t('Want by {date}', { date: formatDisplayDate(purchase.desiredBy, data.today) })}` : ''}</p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" onClick={() => void revisit(purchase)}>{t('Re-check')}</Button>
                  <label className="sr-only" htmlFor={`status-${purchase.id}`}>{t('Decision for {name}', { name: purchase.title })}</label>
                  <select id={`status-${purchase.id}`} className="field min-h-9! w-auto py-1! text-sm!" value={purchase.status} onChange={event => void setStatus(purchase, event.target.value as PurchaseStatus)}>
                    {(Object.keys(DECISION_TEXT) as PurchaseStatus[]).map(status => <option key={status} value={status}>{t(DECISION_TEXT[status])}</option>)}
                  </select>
                  <Button size="sm" variant="ghost" onClick={() => void remove(purchase)} aria-label={t('Delete {name}', { name: purchase.title })}>{t('Delete')}</Button>
                </div>
              </li>
            ))}
          </ul>
        ) : <EmptyState>{t('Save a purchase to revisit it as your situation changes.')}</EmptyState>}
      </Card>
    </>
  )
}

function Result({ evaluation, today, onSave }: { evaluation: { title: string; result: PurchaseEvaluation }; today: string; onSave?: () => void }) {
  const { t, money: formatBDT, date: formatDisplayDate, month: formatMonth, report, number } = useI18n()
  const { analysis, explanationSummary, explanationAvailable } = evaluation.result
  const rows: [string, number, string?][] = [
    [t('Available to spend'), analysis.availableFundsPoisha],
    [t('Bills due in the next 30 days'), -analysis.billsDueSoonPoisha],
    [evaluation.title, -analysis.pricePoisha],
  ]
  return (
    <div className="grid min-w-0 gap-4">
      <Card aria-labelledby="result-title">
        <h2 id="result-title" className="sr-only">{t('Result')}</h2>
        <p className={`rounded-xl border px-4 py-3 font-semibold ${STATUS_STYLE[analysis.status]}`}>{report(analysis.headline)}</p>
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">{t('How the purchase affects your recorded funds')}</caption>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label} className="border-b border-line/60"><th scope="row" className="py-2 text-left font-normal">{label}</th><td className="tabular py-2 text-right">{formatBDT(value)}</td></tr>
            ))}
            <tr className="border-b border-line"><th scope="row" className="py-2 text-left font-semibold">{t('Left after the purchase and bills')}</th><td className="tabular py-2 text-right font-semibold">{formatBDT(analysis.afterPurchasePoisha)}</td></tr>
            <tr className="border-b border-line/60"><th scope="row" className="py-2 text-left font-normal">{t('Your savings buffer')}</th><td className="tabular py-2 text-right">{formatBDT(analysis.savingsBufferPoisha)}</td></tr>
            <tr><th scope="row" className="py-2 text-left font-semibold">{analysis.headroomPoisha >= 0 ? t('Room above your buffer') : t('Shortfall against your buffer')}</th>
              <td className={`tabular py-2 text-right font-bold ${analysis.headroomPoisha >= 0 ? 'text-good' : 'text-danger'}`}>{formatBDT(analysis.headroomPoisha)}</td></tr>
          </tbody>
        </table>

        <dl className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <Stat label={t('Average monthly spending')} value={analysis.averageSpendingPoisha} />
          <Stat label={t('Average monthly income')} value={analysis.averageIncomePoisha} />
          <Stat label={t('Average monthly net')} value={analysis.averageNetPoisha} />
          {analysis.priceShareOfMonthlySpending !== null && <StatText label={t('Price vs. a month’s spending')} text={`${number(analysis.priceShareOfMonthlySpending, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}×`} />}
          {analysis.runwayMonthsAfter !== null && <StatText label={t('Months of spending left after')} text={analysis.runwayMonthsAfter < 0 ? t('None') : number(analysis.runwayMonthsAfter, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} />}
          {analysis.monthsToCoverShortfall !== null && <StatText label={t('Saving up at your average')} text={
            t(analysis.monthsToCoverShortfall === 1 ? 'About {count} month' : 'About {count} months', { count: analysis.monthsToCoverShortfall })
              + (analysis.earliestComfortableDate ? ` (≈ ${formatDisplayDate(analysis.earliestComfortableDate, today)})` : '')
          } />}
          {analysis.projectedHeadroomAtDesiredByPoisha !== null && analysis.desiredBy && (
            <StatText label={t('Projected room by {date}', { date: formatDisplayDate(analysis.desiredBy, today) })} text={formatBDT(analysis.projectedHeadroomAtDesiredByPoisha, { whole: true })} />
          )}
        </dl>
        <p className="mt-2 text-xs text-muted">{t('Averages use {months}.', { months: analysis.monthsUsed.length ? analysis.monthsUsed.map(formatMonth).join(', ') : t('no complete months yet') })}</p>
        {onSave && <Button className="mt-4" onClick={onSave}>{t('Save to revisit later')}</Button>}
      </Card>

      {analysis.billsDueSoon.length > 0 && (
        <Card aria-labelledby="bills-title">
          <h3 id="bills-title" className="mb-2 font-bold">{t('Bills reserved')}</h3>
          <ul className="grid gap-1 text-sm">
            {analysis.billsDueSoon.map((bill, index) => <li key={index} className="flex justify-between"><span>{bill.name} · {formatDisplayDate(bill.dueOn, today)}</span><Money poisha={bill.amountPoisha} /></li>)}
          </ul>
        </Card>
      )}

      <Card aria-labelledby="gaps-title">
        <h3 id="gaps-title" className="mb-2 font-bold">{t('Gaps and assumptions')}</h3>
        {analysis.gaps.length ? (
          <ul className="mb-3 grid gap-2">
            {analysis.gaps.map(gap => <li key={gap.text}><Notice kind={gap.severity === 'warning' ? 'warn' : 'info'}>{report(gap.text)}</Notice></li>)}
          </ul>
        ) : <p className="mb-3 text-sm text-muted">{t('No gaps found in the data this check uses.')}</p>}
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">{analysis.assumptions.map(text => <li key={text}>{report(text)}</li>)}</ul>
      </Card>

      <Card aria-labelledby="ai-title">
        <h3 id="ai-title" className="mb-1 font-bold">{t('AI explanation')}</h3>
        {explanationAvailable ? null : (
          <p className="text-sm text-muted">{t('Not set up yet: the model provider and what data you’re comfortable sharing are still open. The calculation above is complete without it. When it’s switched on, only this summary would be sent: no transactions, places, notes or account names.')}</p>
        )}
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer font-semibold text-brand">{t('View the exact summary')}</summary>
          <pre className="mt-2 overflow-x-auto rounded-xl bg-paper p-3 text-xs">{JSON.stringify(explanationSummary, null, 2)}</pre>
        </details>
      </Card>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number | null }) {
  const { t } = useI18n()
  return <div className="rounded-xl bg-paper px-3 py-2"><dt className="text-xs text-muted">{label}</dt><dd className="mt-0.5 font-semibold">{value === null ? t('Not enough data') : <Money poisha={value} whole />}</dd></div>
}

function StatText({ label, text }: { label: string; text: string }) {
  return <div className="rounded-xl bg-paper px-3 py-2"><dt className="text-xs text-muted">{label}</dt><dd className="tabular mt-0.5 font-semibold">{text}</dd></div>
}
