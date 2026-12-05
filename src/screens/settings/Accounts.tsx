import { useI18n } from '../../app/i18n'
import { useState } from 'react'
import type { Account, AccountKind, AccountResult } from '../../lib/api-types'
import { ACCOUNT_KINDS } from '../../lib/api-types'
import { fundsBreakdown } from '../../lib/accounts'
import { KIND_TEXT, useAccountDetail } from '../../components/accountDetail'
import { parseAmountToPoisha, parseSignedAmountToPoisha, poishaToInput } from '../../lib/money'
import { api, errorMessage } from '../../app/api'
import { useData, useStore } from '../../app/store'
import { Button, Card, Field, Modal, Money, Notice, Toggle } from '../../components/ui'

export default function Accounts() {
  const { t, accountLabel } = useI18n()
  const data = useData()
  const detail = useAccountDetail()
  const [editing, setEditing] = useState<Partial<Account> | null>(null)
  const active = data.accounts.filter(account => !account.isArchived)
  const total = active.reduce((sum, account) => sum + account.balancePoisha, 0)
  const funds = fundsBreakdown(active)
  return (
    <Card aria-labelledby="accounts-title">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="accounts-title" className="font-bold">{t('Accounts')}</h2>
        <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: 'bank', openingBalancePoisha: 0, minimumBalancePoisha: 0, isRestricted: false })}>{t('Add account')}</Button>
      </div>
      <ul className="divide-y divide-line/70">
        {data.accounts.map(account => (
          <li key={account.id}>
            <button type="button" onClick={() => setEditing(account)} className={`flex w-full items-center justify-between gap-3 py-2.5 text-left ${account.isArchived ? 'opacity-55' : ''}`}>
              <span className="min-w-0"><span className="font-semibold">{accountLabel(account)}</span><span className="block text-sm text-muted">{detail(account)}</span></span>
              <Money poisha={account.balancePoisha} className="font-semibold" />
            </button>
          </li>
        ))}
      </ul>
      <dl className="mt-2 grid gap-1 border-t border-line pt-2 text-sm">
        <div className="flex justify-between"><dt className="text-muted">{t('Total in active accounts')}</dt><dd><Money poisha={total} className="font-semibold" /></dd></div>
        {funds.availablePoisha !== total && (
          <div className="flex justify-between"><dt className="text-muted">{t('Available to spend')}</dt><dd><Money poisha={funds.availablePoisha} className="font-semibold" /></dd></div>
        )}
      </dl>
      <p className="mt-1 text-xs text-muted">{t('Balance = opening balance + income − expenses + transfers in − transfers out.')}</p>
      {funds.availablePoisha !== total && <p className="mt-1 text-xs text-muted">{t('Available to spend leaves out minimum balances and restricted balances, and subtracts what you owe.')}</p>}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id ? t('Edit account') : t('New account')}>
        {editing && <AccountForm key={editing.id ?? 'new'} account={editing} onDone={() => setEditing(null)} />}
      </Modal>
    </Card>
  )
}

const amountText = (poisha: number | undefined) => (poisha ? poishaToInput(poisha) : '')
/** null for empty, undefined for text that isn't an amount. */
const optionalAmount = (text: string) => (text.trim() ? parseAmountToPoisha(text) ?? undefined : null)

function DaySelect({ id, value, onChange }: { id: string; value: number; onChange: (value: number) => void }) {
  const { t, number } = useI18n()
  return (
    <select id={id} className="field" value={value} onChange={event => onChange(Number(event.target.value))}>
      <option value={0}>{t('Not set')}</option>
      {Array.from({ length: 31 }, (_, index) => index + 1).map(day => <option key={day} value={day}>{number(day)}</option>)}
    </select>
  )
}

function AccountForm({ account, onDone }: { account: Partial<Account>; onDone: () => void }) {
  const { t, report } = useI18n()
  const { accountSaved } = useStore()
  const [name, setName] = useState(account.name ?? '')
  const [kind, setKind] = useState<AccountKind>(account.kind ?? 'bank')
  const [opening, setOpening] = useState(account.openingBalancePoisha ? `${account.openingBalancePoisha < 0 ? '-' : ''}${poishaToInput(Math.abs(account.openingBalancePoisha))}` : '0')
  // A card's opening balance is entered as what was owed, a positive number.
  const [owedAtStart, setOwedAtStart] = useState(account.kind === 'credit_card' ? amountText(Math.max(0, -(account.openingBalancePoisha ?? 0))) : '')
  const [limit, setLimit] = useState(amountText(account.creditLimitPoisha ?? undefined))
  const [statementDay, setStatementDay] = useState(account.statementDay ?? 0)
  const [dueDay, setDueDay] = useState(account.paymentDueDay ?? 0)
  const [minimumPercent, setMinimumPercent] = useState(amountText(account.minimumPaymentBps ?? undefined))
  const [minimumFloor, setMinimumFloor] = useState(amountText(account.minimumPaymentFloorPoisha ?? undefined))
  const [reminderDays, setReminderDays] = useState<number | null>(account.id ? account.dueReminderDays ?? null : 3)
  const [minimum, setMinimum] = useState(amountText(account.minimumBalancePoisha))
  const [restricted, setRestricted] = useState(account.isRestricted ?? false)
  const [restrictionNote, setRestrictionNote] = useState(account.restrictionNote ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isCard = kind === 'credit_card'

  const save = async (patch: Record<string, unknown>) => {
    setBusy(true)
    setError('')
    try {
      accountSaved(await api<AccountResult>(account.id ? 'PATCH' : 'POST', account.id ? `/api/accounts/${account.id}` : '/api/accounts', patch))
      onDone()
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-4" noValidate onSubmit={event => {
      event.preventDefault()
      if (!name.trim()) return setError('Name the account.')
      if (isCard) {
        const owed = owedAtStart.trim() ? parseAmountToPoisha(owedAtStart) : 0
        const creditLimitPoisha = optionalAmount(limit)
        const minimumPaymentBps = optionalAmount(minimumPercent)
        const minimumPaymentFloorPoisha = optionalAmount(minimumFloor)
        if (owed === null) return setError('Enter what you owed when you started, or leave it empty.')
        if (creditLimitPoisha === undefined) return setError('Enter the credit limit, or leave it empty.')
        if (minimumPaymentBps === undefined || (minimumPaymentBps ?? 0) > 10_000) return setError('Enter the minimum payment as a percentage up to 100, or leave it empty.')
        if (minimumPaymentFloorPoisha === undefined) return setError('Enter the smallest minimum payment, or leave it empty.')
        if (!statementDay !== !dueDay) return setError('Set both the statement day and the payment due day, or neither.')
        return void save({
          name: name.trim(), kind, openingBalancePoisha: -owed, creditLimitPoisha, minimumPaymentBps, minimumPaymentFloorPoisha,
          statementDay: statementDay || null, paymentDueDay: dueDay || null, dueReminderDays: reminderDays,
        })
      }
      const openingBalancePoisha = parseSignedAmountToPoisha(opening)
      const minimumBalancePoisha = minimum.trim() ? parseAmountToPoisha(minimum) : 0
      if (openingBalancePoisha === null) return setError('Enter the opening balance, or 0.')
      if (minimumBalancePoisha === null) return setError('Enter the minimum balance, or leave it empty.')
      void save({
        name: name.trim(), kind, openingBalancePoisha, minimumBalancePoisha,
        isRestricted: restricted, restrictionNote: restricted ? restrictionNote.trim() || null : null,
      })
    }}>
      <Field label={t('Name')}>{id => <input id={id} className="field" value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder={t('City Bank, bKash, Wallet…')} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Type')}>{id => (
          <select id={id} className="field" value={kind} onChange={event => setKind(event.target.value as AccountKind)}>
            {ACCOUNT_KINDS.map(option => <option key={option} value={option}>{t(KIND_TEXT[option])}</option>)}
          </select>
        )}</Field>
        {isCard ? (
          <Field label={t('Owed when you started (৳)')} hint={t('The card balance before your first record here.')}>{(id, hint) => <input id={id} aria-describedby={hint} className="field tabular" inputMode="decimal" placeholder="0" value={owedAtStart} onChange={event => setOwedAtStart(event.target.value)} />}</Field>
        ) : (
          <Field label={t('Opening balance (৳)')} hint={t('What it held before your first record here.')}>{(id, hint) => <input id={id} aria-describedby={hint} className="field tabular" inputMode="decimal" value={opening} onChange={event => setOpening(event.target.value)} />}</Field>
        )}
      </div>
      {isCard && (
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm text-muted">{t('From your card’s terms. Leave anything you don’t know empty.')}</legend>
          <Field label={t('Credit limit (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={limit} onChange={event => setLimit(event.target.value)} />}</Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Statement day')}>{id => <DaySelect id={id} value={statementDay} onChange={setStatementDay} />}</Field>
            <Field label={t('Payment due day')}>{id => <DaySelect id={id} value={dueDay} onChange={setDueDay} />}</Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('Minimum payment (%)')}>{id => <input id={id} className="field tabular" inputMode="decimal" placeholder="5" value={minimumPercent} onChange={event => setMinimumPercent(event.target.value)} />}</Field>
            <Field label={t('But at least (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" placeholder="500" value={minimumFloor} onChange={event => setMinimumFloor(event.target.value)} />}</Field>
          </div>
          <Field label={t('Payment reminder')}>{id => (
            <select id={id} className="field" value={reminderDays ?? ''} onChange={event => setReminderDays(event.target.value === '' ? null : Number(event.target.value))}>
              <option value="">{t('No reminder')}</option>
              <option value="0">{t('On the due date')}</option>
              {[1, 3, 5, 7].map(days => <option key={days} value={days}>{t(days === 1 ? '{count} day before' : '{count} days before', { count: days })}</option>)}
            </select>
          )}</Field>
        </fieldset>
      )}
      {!isCard && (
        <>
          <Field label={t('Minimum balance (৳)')} hint={t('The least the bank lets you keep, such as ৳500. Money below it isn’t counted as spendable. Leave empty if there’s none.')}>
            {(id, hint) => <input id={id} aria-describedby={hint} className="field tabular" inputMode="decimal" placeholder="0" value={minimum} onChange={event => setMinimum(event.target.value)} />}
          </Field>
          <div>
            <Toggle checked={restricted} onChange={setRestricted} label={t('Restricted balance')}
              description={t('Can’t be cashed out, and only pays at certain places, like loyalty points or a merchant-only wallet. It isn’t counted as spendable money.')} />
            {restricted && (
              <Field label={t('Where can it be used?')} className="mt-2">
                {id => <input id={id} className="field" value={restrictionNote} maxLength={200} placeholder={t('Online shops that accept it')} onChange={event => setRestrictionNote(event.target.value)} />}
              </Field>
            )}
          </div>
        </>
      )}
      {error && <Notice kind="error">{report(error)}</Notice>}
      <div className="flex flex-wrap justify-between gap-2">
        {account.id ? (
          <Button variant={account.isArchived ? 'secondary' : 'danger'} disabled={busy} onClick={() => void save({ isArchived: !account.isArchived })}>{account.isArchived ? t('Restore') : t('Archive')}</Button>
        ) : <span />}
        <Button type="submit" variant="primary" disabled={busy}>{t('Save')}</Button>
      </div>
    </form>
  )
}
