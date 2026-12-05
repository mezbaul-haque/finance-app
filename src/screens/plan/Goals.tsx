import { useI18n } from '../../app/i18n'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import type { Goal, GoalProgress, GoalsResponse } from '../../lib/goals'
import { parseAmountToPoisha, poishaToInput } from '../../lib/money'
import { api, errorMessage } from '../../app/api'
import { navigate } from '../../app/router'
import { useData } from '../../app/store'
import { Button, Card, EmptyState, Field, Modal, Money, Notice } from '../../components/ui'

type Draft = Partial<Goal>

export default function Goals() {
  const { t, report, month: formatMonth } = useI18n()
  const [state, setState] = useState<GoalsResponse | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)

  const fetchGoals = useCallback(() => {
    api<GoalsResponse>('GET', '/api/goals').then(setState).catch(cause => setError(errorMessage(cause)))
  }, [])
  useEffect(fetchGoals, [fetchGoals])
  const load = () => {
    setError('')
    fetchGoals()
  }

  const visible = state?.goals.filter(goal => goal.status !== 'archived') ?? []
  return (
    <Card aria-labelledby="goals-title" className="mt-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 id="goals-title" className="font-bold">{t('Saving for')}</h2>
        <Button size="sm" variant="ghost" onClick={() => setDraft({})}>{t('Add goal')}</Button>
      </div>
      <p className="mb-3 text-sm text-muted">{t('Plan for something to buy, like a bike. See what to set aside each month and how your recent months compare.')}</p>
      {error && <Notice kind="error" className="mb-3">{report(error)} <button type="button" className="font-semibold underline" onClick={load}>{t('Retry')}</button></Notice>}
      {!state ? (!error && <p role="status" className="text-muted">{t('Loading…')}</p>) : visible.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {visible.map(goal => {
            const progress = state.progress.find(item => item.goalId === goal.id)
            return progress ? <GoalItem key={goal.id} goal={goal} progress={progress} today={state.today} onEdit={() => setDraft(goal)} /> : null
          })}
        </ul>
      ) : <EmptyState>{t('No goals yet. Add one to see what it takes to get there.')}</EmptyState>}
      {state && visible.length > 0 && (
        <p className="mt-3 text-xs text-muted">{t('Estimates assume all of your average monthly surplus goes to one goal. Averages use {months}. They show a pace, not a promise.', {
          months: state.monthsUsed.length ? state.monthsUsed.map(formatMonth).join(', ') : t('no complete months yet'),
        })}</p>
      )}
      <Modal open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? t('Edit goal') : t('New goal')}>
        {draft && <GoalForm key={draft.id ?? 'new'} draft={draft} onDone={result => { if (result) setState(result); setDraft(null) }} />}
      </Modal>
    </Card>
  )
}

function GoalItem({ goal, progress, today, onEdit }: { goal: Goal; progress: GoalProgress; today: string; onEdit: () => void }) {
  const { t, money: formatBDT, date: formatDate, number, accountLabel } = useI18n()
  const data = useData()
  const account = data.accounts.find(item => item.id === goal.accountId)
  const percent = Math.round(progress.share * 100)
  const months = (count: number) => t(count === 1 ? 'about {count} month' : 'about {count} months', { count })
  const average = progress.averageNetPoisha !== null && progress.averageNetPoisha > 0 ? formatBDT(progress.averageNetPoisha, { whole: true }) : null
  const tone = progress.pace === 'reached' || progress.pace === 'on_track' ? 'bg-brand-soft text-good' : progress.pace === 'behind' || progress.pace === 'past_date' ? 'bg-warn-soft text-warn' : 'bg-paper text-muted'
  const checkInDecide = () => {
    const query = new URLSearchParams({ title: goal.name, price: String(goal.targetPoisha) })
    if (goal.targetDate) query.set('by', goal.targetDate)
    navigate(`/decide?${query}`)
  }
  return (
    <li className={`rounded-xl border p-3 ${goal.status === 'done' ? 'border-dashed border-line bg-paper' : 'border-line'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">{goal.name}{goal.status === 'done' && <span className="ml-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs text-good">{t('Done')}</span>}</span>
        <span className="text-sm text-muted">{goal.targetDate ? t('by {date}', { date: formatDate(goal.targetDate, today) }) : t('No date')}</span>
      </div>
      <p className="mt-1 text-sm"><Money poisha={progress.savedPoisha} className="font-semibold" /> <span className="text-muted">{t('of {target}', { target: formatBDT(goal.targetPoisha) })}</span></p>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-label={t('{name} saved', { name: goal.name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1 text-xs text-muted">{account ? t('Counts what you can spend from {account}', { account: accountLabel(account) }) : t('Saved so far, updated by you')} · {t('{percent}% there', { percent: number(percent) })}</p>
      {goal.status === 'active' && (
        <div className={`mt-2 rounded-lg px-3 py-2 text-sm ${tone}`}>
          {progress.pace === 'reached' && t('Target reached.')}
          {progress.pace === 'past_date' && t('The date has passed with {amount} still to go.', { amount: formatBDT(progress.remainingPoisha, { whole: true }) })}
          {progress.monthlyNeededPoisha !== null && progress.pace !== 'reached' && (
            <p className="font-semibold">{t('Set aside {amount} a month to get there by {date}.', { amount: formatBDT(progress.monthlyNeededPoisha, { whole: true }), date: formatDate(goal.targetDate!, today) })}</p>
          )}
          {(progress.pace === 'on_track' || progress.pace === 'behind' || progress.pace === 'no_date') && average && progress.monthsAtAverage !== null && progress.estimatedDate && (
            <p>
              {t('At your average surplus of {amount} a month: {months} (≈ {date}).', { amount: average, months: months(progress.monthsAtAverage), date: formatDate(progress.estimatedDate, today) })}
              {progress.pace === 'on_track' && ` ${t('That’s in time.')}`}
              {progress.pace === 'behind' && ` ${t('That’s later than your date.')}`}
            </p>
          )}
          {progress.pace === 'unknown' && <p>{progress.averageNetPoisha === null
            ? t('Record a full month to see how long it would take at your usual pace.')
            : t('Your recent months don’t show a surplus yet, so there’s no estimate.')}</p>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        <Button size="sm" variant="ghost" onClick={onEdit}>{t('Edit')}</Button>
        {goal.status === 'active' && <Button size="sm" variant="ghost" onClick={checkInDecide}>{t('Check in Decide')}</Button>}
      </div>
    </li>
  )
}

function GoalForm({ draft, onDone }: { draft: Draft; onDone: (result: GoalsResponse | null) => void }) {
  const { t, report, accountLabel } = useI18n()
  const data = useData()
  const [name, setName] = useState(draft.name ?? '')
  const [target, setTarget] = useState(draft.targetPoisha ? poishaToInput(draft.targetPoisha) : '')
  const [targetDate, setTargetDate] = useState(draft.targetDate ?? '')
  const [accountId, setAccountId] = useState(draft.accountId ?? '')
  const [saved, setSaved] = useState(draft.savedPoisha ? poishaToInput(draft.savedPoisha) : '')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')
  const accounts = data.accounts.filter(account => account.kind !== 'credit_card' && (!account.isArchived || account.id === draft.accountId))

  async function send(method: 'POST' | 'PATCH' | 'DELETE', body?: object) {
    setBusy(true)
    setError('')
    try {
      onDone(await api<GoalsResponse>(method, draft.id ? `/api/goals/${draft.id}` : '/api/goals', body))
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const targetPoisha = parseAmountToPoisha(target)
    const savedPoisha = saved.trim() ? parseAmountToPoisha(saved) : 0
    if (!name.trim()) return setError('Name the goal.')
    if (targetPoisha === null) return setError('Enter the target amount, like 250000.')
    if (savedPoisha === null) return setError('Enter what you’ve saved so far, or leave it empty.')
    void send(draft.id ? 'PATCH' : 'POST', { name: name.trim(), targetPoisha, targetDate: targetDate || null, accountId: accountId || null, savedPoisha: accountId ? draft.savedPoisha ?? 0 : savedPoisha })
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Field label={t('What are you saving for?')}>{id => <input id={id} className="field" value={name} maxLength={80} placeholder={t('Bike, laptop, trip…')} onChange={event => setName(event.target.value)} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Target (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={target} placeholder="250000" onChange={event => setTarget(event.target.value)} />}</Field>
        <Field label={t('Want it by')}>{id => <input id={id} type="date" className="field" min={data.today} value={targetDate} onChange={event => setTargetDate(event.target.value)} />}</Field>
      </div>
      <Field label={t('Where is the money kept?')} hint={t('Link an account you use only for this, and its spendable balance counts as saved.')}>{(id, hint) => (
        <select id={id} aria-describedby={hint} className="field" value={accountId} onChange={event => setAccountId(event.target.value)}>
          <option value="">{t('I’ll update it myself')}</option>
          {accounts.map(account => <option key={account.id} value={account.id}>{accountLabel(account)}</option>)}
        </select>
      )}</Field>
      {!accountId && <Field label={t('Saved so far (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={saved} placeholder="0" onChange={event => setSaved(event.target.value)} />}</Field>}
      {error && <Notice kind="error">{report(error)}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {draft.id ? (
          <div className="flex flex-wrap gap-2">
            {confirmDelete ? (
              <>
                <Button variant="danger" disabled={busy} onClick={() => void send('DELETE')}>{t('Delete for good')}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>{t('Keep')}</Button>
              </>
            ) : (
              <>
                <Button disabled={busy} onClick={() => void send('PATCH', { status: draft.status === 'active' ? 'done' : 'active' })}>{draft.status === 'active' ? t('Mark as done') : t('Reopen')}</Button>
                <Button variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>{t('Delete')}</Button>
              </>
            )}
          </div>
        ) : <span />}
        <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Saving…') : t('Save')}</Button>
      </div>
    </form>
  )
}
