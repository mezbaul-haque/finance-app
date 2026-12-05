import { useI18n } from '../app/i18n'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Account, Transfer, TransferDeleteResult, TransferResult } from '../lib/api-types'
import { parseAmountToPoisha, poishaToInput } from '../lib/money'
import { api, errorMessage } from '../app/api'
import { Button, Field, Modal, Notice } from './ui'
import { useTransferTitle } from './transferTitle'

export function TransferRow({ transfer, accounts, today, onSelect }: {
  transfer: Transfer; accounts: Account[]; today: string; onSelect: (transfer: Transfer) => void
}) {
  const { t, date: formatDisplayDate, money: formatBDT } = useI18n()
  const title = useTransferTitle(accounts)
  return (
    <li>
      <button type="button" onClick={() => onSelect(transfer)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-paper">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-soft text-base font-bold text-brand-dark" aria-hidden="true">⇄</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title(transfer)}</span>
          <span className="block truncate text-sm text-muted">
            {[formatDisplayDate(transfer.occurredOn, today), t('Transfer'), transfer.note].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="tabular font-semibold text-muted">{formatBDT(transfer.amountPoisha)}</span>
      </button>
    </li>
  )
}

export function TransferEditor({ transfer, accounts, onClose, onSaved, onDeleted }: {
  transfer: Transfer | null
  accounts: Account[]
  onClose: () => void
  onSaved: (result: TransferResult) => void
  onDeleted: (result: TransferDeleteResult) => void
}) {
  const { t } = useI18n()
  return (
    <Modal open={!!transfer} onClose={onClose} title={t('Edit transfer')}>
      {transfer && <EditorForm key={transfer.id} transfer={transfer} accounts={accounts} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} />}
    </Modal>
  )
}

function EditorForm({ transfer, accounts, onClose, onSaved, onDeleted }: {
  transfer: Transfer; accounts: Account[]; onClose: () => void; onSaved: (result: TransferResult) => void; onDeleted: (result: TransferDeleteResult) => void
}) {
  const { t, report, accountLabel } = useI18n()
  const [amount, setAmount] = useState(poishaToInput(transfer.amountPoisha))
  const [occurredOn, setOccurredOn] = useState(transfer.occurredOn)
  const [fromAccountId, setFromAccountId] = useState(transfer.fromAccountId)
  const [toAccountId, setToAccountId] = useState(transfer.toAccountId)
  const [note, setNote] = useState(transfer.note ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  const used = [transfer.fromAccountId, transfer.toAccountId]
  const options = accounts.filter(account => !account.isArchived || used.includes(account.id))

  async function submit(event: FormEvent) {
    event.preventDefault()
    const amountPoisha = parseAmountToPoisha(amount)
    if (amountPoisha === null) return setError('Enter a positive amount with up to two decimals.')
    if (fromAccountId === toAccountId) return setError('Choose two different accounts.')
    setBusy(true)
    setError('')
    try {
      onSaved(await api<TransferResult>('PATCH', `/api/transfers/${transfer.id}`, { fromAccountId, toAccountId, amountPoisha, occurredOn, note: note.trim() || null }))
      onClose()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    setError('')
    try {
      onDeleted(await api<TransferDeleteResult>('DELETE', `/api/transfers/${transfer.id}`))
      onClose()
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

  const select = (value: string, onChange: (value: string) => void) => (id: string) => (
    <select id={id} className="field" value={value} onChange={event => onChange(event.target.value)}>
      {options.map(option => <option key={option.id} value={option.id}>{accountLabel(option)}</option>)}
    </select>
  )

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('From account')}>{select(fromAccountId, setFromAccountId)}</Field>
        <Field label={t('To account')}>{select(toAccountId, setToAccountId)}</Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Amount (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />}</Field>
        <Field label={t('Date')}>{id => <input id={id} className="field" type="date" value={occurredOn} onChange={event => event.target.value && setOccurredOn(event.target.value)} />}</Field>
      </div>
      <Field label={t('Note')}>{id => <input id={id} className="field" value={note} maxLength={500} onChange={event => setNote(event.target.value)} />}</Field>
      <p className="text-xs text-muted">{t('A transfer moves money between your accounts. It isn’t counted as income or spending.')}</p>
      {error && <Notice kind="error">{report(error)}</Notice>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {confirmDelete ? (
          <div className="flex items-center gap-2">
            <Button variant="danger" onClick={remove} disabled={busy}>{t('Delete for good')}</Button>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>{t('Keep')}</Button>
          </div>
        ) : (
          <Button variant="danger" onClick={() => setConfirmDelete(true)} disabled={busy}>{t('Delete')}</Button>
        )}
        <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Saving…') : t('Save changes')}</Button>
      </div>
    </form>
  )
}
