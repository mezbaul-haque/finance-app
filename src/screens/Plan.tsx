import { useI18n } from '../app/i18n'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Kind, TransactionResult } from '../lib/api-types'
import type { Frequency, RecurringRule, RecurringRuleInput, RecurringSuggestion } from '../lib/recurring'
import { parseAmountToPoisha, poishaToInput } from '../lib/money'
import { api, errorMessage } from '../app/api'
import { Link } from '../app/Link'
import { useData, useStore } from '../app/store'
import { Button, Card, EmptyState, Field, Modal, Notice, PageTitle, Spinner } from '../components/ui'
import Goals from './plan/Goals'

type PlanData = { today: string; rules: RecurringRule[]; due: { ruleId: string; dueOn: string }[]; suggestions: RecurringSuggestion[] }
type Draft = Partial<RecurringRule> & { fromSuggestion?: string }

const FREQUENCY_TEXT: Record<Frequency, string> = { weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' }

export default function Plan() {
  const { t, money: formatBDT, date: formatDisplayDate, report, categoryLabel, accountLabel } = useI18n()
  const data = useData()
  const store = useStore()
  const { patch } = store
  const [plan, setPlan] = useState<PlanData | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)

  const [version, setVersion] = useState(0)
  const load = useCallback(() => setVersion(value => value + 1), [])

  useEffect(() => {
    let active = true
    api<PlanData>('GET', '/api/recurring')
      .then(result => {
        if (!active) return
        setPlan(result)
        setError('')
        patch(current => ({ ...current, dueReviewCount: result.due.length }))
      })
      .catch(cause => { if (active) setError(errorMessage(cause)) })
    return () => { active = false }
  }, [patch, version])

  const categories = new Map(data.categories.map(category => [category.id, categoryLabel(category)]))
  const accounts = new Map(data.accounts.map(account => [account.id, accountLabel(account)]))

  return (
    <>
      <PageTitle title={t('Plan')} eyebrow={t('Recurring & reminders')} action={<Button variant="primary" onClick={() => setDraft({ kind: 'expense', frequency: 'monthly' })}>{t('Add recurring entry')}</Button>} />
      {error && <Notice kind="error" className="mb-4">{report(error)} <button type="button" className="font-semibold underline" onClick={load}>{t('Retry')}</button></Notice>}
      {!plan ? (!error && <Spinner />) : (
        <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-2 lg:items-start">
          <div className="grid min-w-0 gap-4">
            <Card aria-labelledby="due-title">
              <h2 id="due-title" className="mb-1 font-bold">{t('Ready to review')}</h2>
              <p className="mb-3 text-sm text-muted">{t('Confirm what actually happened. Nothing is recorded until you confirm it.')}</p>
              {plan.due.length ? (
                <ul className="grid gap-3">
                  {plan.due.map(item => {
                    const rule = plan.rules.find(candidate => candidate.id === item.ruleId)
                    return rule ? <DueItem key={`${item.ruleId}:${item.dueOn}`} rule={rule} dueOn={item.dueOn} today={plan.today} onDone={result => { if (result) store.transactionSaved(result); void load() }} /> : null
                  })}
                </ul>
              ) : <EmptyState>{t('Nothing is due. Upcoming entries appear here on their due date.')}</EmptyState>}
            </Card>

            {plan.suggestions.length > 0 && (
              <Card aria-labelledby="suggestions-title">
                <h2 id="suggestions-title" className="mb-1 font-bold">{t('Suggested from your history')}</h2>
                <p className="mb-3 text-sm text-muted">{t('These repeated in at least three recent months with similar amounts.')}</p>
                <ul className="grid gap-2">
                  {plan.suggestions.map(suggestion => (
                    <li key={suggestion.key} className="rounded-xl border border-line p-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold">{suggestion.name}</span>
                        <span className="tabular font-semibold">{formatBDT(suggestion.amountPoisha)}</span>
                      </div>
                      <p className="text-sm text-muted">{categories.get(suggestion.categoryId ?? '') ?? t('No category')} · {t('Around day {day}', { day: suggestion.dayOfMonth })} · {t('Seen in {count} months', { count: suggestion.months.length })}</p>
                      <div className="mt-2 flex gap-2">
                        <Button size="sm" variant="primary" onClick={() => setDraft({
                          name: suggestion.name, kind: suggestion.kind, amountPoisha: suggestion.amountPoisha, categoryId: suggestion.categoryId,
                          accountId: suggestion.accountId, frequency: 'monthly', nextDueOn: suggestion.nextDueOn, remindDaysBefore: suggestion.kind === 'expense' ? 2 : null, fromSuggestion: suggestion.key,
                        })}>{t('Set up')}</Button>
                        <Button size="sm" variant="ghost" onClick={async () => {
                          await api('POST', '/api/recurring/suggestions/dismiss', { key: suggestion.key }).catch(() => undefined)
                          setPlan(current => current && { ...current, suggestions: current.suggestions.filter(item => item.key !== suggestion.key) })
                        }}>{t('Not recurring')}</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>

          <Card aria-labelledby="rules-title">
            <h2 id="rules-title" className="mb-1 font-bold">{t('Recurring entries')}</h2>
            <p className="mb-3 text-sm text-muted">
              {t('Bills can remind you before they’re due.')} <Link to="/settings" className="font-semibold text-brand underline">{t('Notification settings')}</Link>
            </p>
            {plan.rules.length ? (
              <ul className="divide-y divide-line/70">
                {plan.rules.map(rule => (
                  <li key={rule.id}>
                    <button type="button" onClick={() => setDraft(rule)} className={`flex w-full items-center gap-3 py-3 text-left ${rule.isActive ? '' : 'opacity-60'}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{rule.name}{!rule.isActive && ` (${t('Paused')})`}</span>
                        <span className="block truncate text-sm text-muted">
                          {[t(FREQUENCY_TEXT[rule.frequency]), t('next {date}', { date: formatDisplayDate(rule.nextDueOn, plan.today) }), categories.get(rule.categoryId ?? ''), accounts.get(rule.accountId ?? '')].filter(Boolean).join(' · ')}
                        </span>
                        <span className="block text-xs text-muted">
                          {rule.remindDaysBefore === null ? t('No advance reminder') : rule.remindersMuted ? t('Reminders muted') : rule.remindDaysBefore === 0 ? t('Reminder on the due date') : t(rule.remindDaysBefore === 1 ? 'Reminder {days} day before' : 'Reminder {days} days before', { days: rule.remindDaysBefore })}
                        </span>
                      </span>
                      <span className={`tabular font-semibold ${rule.kind === 'income' ? 'text-good' : ''}`}>{formatBDT(rule.amountPoisha, { signed: rule.kind === 'income' })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <EmptyState>{t('Add rent, bills, subscriptions or salary to get reminders and one-tap confirmation.')}</EmptyState>}
          </Card>
        </div>
      )}
      <Goals />
      <RuleEditor draft={draft} onClose={() => setDraft(null)} onSaved={async fromSuggestion => {
        if (fromSuggestion) await api('POST', '/api/recurring/suggestions/dismiss', { key: fromSuggestion }).catch(() => undefined)
        setDraft(null)
        void load()
      }} />
    </>
  )
}

function DueItem({ rule, dueOn, today, onDone }: { rule: RecurringRule; dueOn: string; today: string; onDone: (result: TransactionResult | null) => void }) {
  const { t, date: formatDisplayDate, report } = useI18n()
  const [amount, setAmount] = useState(poishaToInput(rule.amountPoisha))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const act = async (action: 'confirm' | 'skip') => {
    const amountPoisha = parseAmountToPoisha(amount)
    if (action === 'confirm' && amountPoisha === null) return setError('Enter the actual amount.')
    setBusy(true)
    setError('')
    try {
      const result = await api<TransactionResult & { rule: RecurringRule }>('POST', `/api/recurring/${rule.id}/${action}`, action === 'confirm' ? { dueOn, amountPoisha } : { dueOn })
      onDone(action === 'confirm' ? result : null)
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }
  return (
    <li className="rounded-xl border border-warn/30 bg-warn-soft/50 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{rule.name}</span>
        <span className="text-sm text-muted">{dueOn < today ? t('Was due {date}', { date: formatDisplayDate(dueOn, today) }) : t('Due today')}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`due-${rule.id}`}>{t('Actual amount for {name}', { name: rule.name })}</label>
        <input id={`due-${rule.id}`} className="field tabular max-w-36" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void act('confirm')}>{rule.kind === 'expense' ? t('Paid') : t('Received')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act('skip')}>{t('Skip this time')}</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{report(error)}</p>}
    </li>
  )
}

function RuleEditor({ draft, onClose, onSaved }: { draft: Draft | null; onClose: () => void; onSaved: (fromSuggestion?: string) => void }) {
  const { t } = useI18n()
  return (
    <Modal open={!!draft} onClose={onClose} title={draft?.id ? t('Edit recurring entry') : t('New recurring entry')}>
      {draft && <RuleForm key={draft.id ?? draft.fromSuggestion ?? 'new'} draft={draft} onSaved={onSaved} onClose={onClose} />}
    </Modal>
  )
}

function RuleForm({ draft, onSaved, onClose }: { draft: Draft; onSaved: (fromSuggestion?: string) => void; onClose: () => void }) {
  const { t, report, categoryLabel, accountLabel } = useI18n()
  const data = useData()
  const [name, setName] = useState(draft.name ?? '')
  const [kind, setKind] = useState<Kind>(draft.kind ?? 'expense')
  const [amount, setAmount] = useState(draft.amountPoisha ? poishaToInput(draft.amountPoisha) : '')
  const [categoryId, setCategoryId] = useState(draft.categoryId ?? '')
  const [accountId, setAccountId] = useState(draft.accountId ?? data.settings.lastAccountId ?? '')
  const [frequency, setFrequency] = useState<Frequency>(draft.frequency ?? 'monthly')
  const [nextDueOn, setNextDueOn] = useState(draft.nextDueOn ?? data.today)
  const [remind, setRemind] = useState(draft.remindDaysBefore === undefined ? '2' : draft.remindDaysBefore === null ? '' : String(draft.remindDaysBefore))
  const [isActive, setIsActive] = useState(draft.isActive ?? true)
  const [muted, setMuted] = useState(draft.remindersMuted ?? false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    const amountPoisha = parseAmountToPoisha(amount)
    if (!name.trim()) return setError('Give it a name, like “Rent”.')
    if (amountPoisha === null) return setError('Enter the usual amount.')
    if (!categoryId) return setError('Choose a category.')
    const body: RecurringRuleInput = {
      name: name.trim(), kind, amountPoisha, categoryId, accountId: accountId || null, frequency, nextDueOn,
      remindDaysBefore: kind === 'expense' && remind !== '' ? Number(remind) : null, isActive, remindersMuted: muted,
    }
    setBusy(true)
    setError('')
    try {
      await api(draft.id ? 'PATCH' : 'POST', draft.id ? `/api/recurring/${draft.id}` : '/api/recurring', body)
      onSaved(draft.fromSuggestion)
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

  async function remove() {
    if (!draft.id) return
    setBusy(true)
    try {
      await api('DELETE', `/api/recurring/${draft.id}`)
      onSaved()
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div role="radiogroup" aria-label={t('Type')} className="grid grid-cols-2 gap-2">
        {(['expense', 'income'] as const).map(option => (
          <button key={option} type="button" role="radio" aria-checked={kind === option} onClick={() => { if (option !== kind) { setKind(option); setCategoryId('') } }}
            className={`min-h-11 rounded-xl border font-semibold capitalize ${kind === option ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line'}`}>{option === 'expense' ? t('Bill / expense') : t('Income')}</button>
        ))}
      </div>
      <Field label={t('Name')}>{id => <input id={id} className="field" value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder={t('Rent, Internet, Salary…')} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Usual amount (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />}</Field>
        <Field label={t('Repeats')}>{id => (
          <select id={id} className="field" value={frequency} onChange={event => setFrequency(event.target.value as Frequency)}>
            {(Object.keys(FREQUENCY_TEXT) as Frequency[]).map(option => <option key={option} value={option}>{t(FREQUENCY_TEXT[option])}</option>)}
          </select>
        )}</Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Category')}>{id => (
          <select id={id} className="field" value={categoryId} onChange={event => setCategoryId(event.target.value)}>
            <option value="">{t('Choose…')}</option>
            {data.categories.filter(category => category.kind === kind && !category.isArchived).map(category => <option key={category.id} value={category.id}>{categoryLabel(category)}</option>)}
          </select>
        )}</Field>
        <Field label={t('Account')}>{id => (
          <select id={id} className="field" value={accountId} onChange={event => setAccountId(event.target.value)}>
            <option value="">{t('Last used')}</option>
            {data.accounts.filter(account => !account.isArchived).map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
          </select>
        )}</Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Next due')}>{id => <input id={id} type="date" className="field" value={nextDueOn} onChange={event => event.target.value && setNextDueOn(event.target.value)} />}</Field>
        {kind === 'expense' && (
          <Field label={t('Remind me')}>{id => (
            <select id={id} className="field" value={remind} onChange={event => setRemind(event.target.value)}>
              <option value="">{t('No advance reminder')}</option>
              <option value="0">{t('On the due date')}</option>
              {[1, 2, 3, 5, 7].map(days => <option key={days} value={days}>{t(days === 1 ? '{days} day before' : '{days} days before', { days })}</option>)}
            </select>
          )}</Field>
        )}
      </div>
      {draft.id && (
        <div className="grid gap-2 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-brand" checked={isActive} onChange={event => setIsActive(event.target.checked)} /> {t('Active')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-brand" checked={muted} onChange={event => setMuted(event.target.checked)} /> {t('Mute notifications for this entry')}</label>
        </div>
      )}
      {error && <Notice kind="error">{report(error)}</Notice>}
      <div className="flex flex-wrap justify-between gap-2">
        {draft.id ? <Button variant="danger" onClick={remove} disabled={busy}>{t('Delete')}</Button> : <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>}
        <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button>
      </div>
    </form>
  )
}
