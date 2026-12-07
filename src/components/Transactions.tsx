import { useI18n } from '../app/i18n'
import { useState } from 'react'
import type { FormEvent } from 'react'
import type { Account, Category, DeleteResult, Kind, Transaction, TransactionResult } from '../lib/api-types'
import { parseAmountToPoisha, poishaToInput } from '../lib/money'
import { api, errorMessage } from '../app/api'
import { Button, Field, Modal, Notice } from './ui'

export function TransactionRow({ transaction, categories, accounts, today, showRecordedTime = false, onSelect }: {
  transaction: Transaction; categories: Category[]; accounts: Account[]; today: string; showRecordedTime?: boolean; onSelect: (transaction: Transaction) => void
}) {
  const { t, date: formatDisplayDate, dateTime, money: formatBDT, categoryLabel, accountLabel } = useI18n()
  const wasEdited = Date.parse(transaction.updatedAt) > Date.parse(transaction.createdAt)
  const recordedAt = wasEdited ? transaction.updatedAt : transaction.createdAt
  const recordedDate = new Date(recordedAt)
  const category = categories.find(item => item.id === transaction.categoryId)
  const account = accounts.find(item => item.id === transaction.accountId)
  const categoryName = category ? categoryLabel(category) : null
  const title = transaction.merchant || categoryName || t('Uncategorised')
  const sign = transaction.kind === 'income' ? 1 : -1
  return (
    <li>
      <button type="button" onClick={() => onSelect(transaction)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-paper">
        <span className="grid size-9 shrink-0 place-items-center rounded-full text-sm font-bold text-white" style={{ background: category?.color ?? '#64748b' }} aria-hidden="true">
          {Array.from(categoryName ?? '?')[0]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title}</span>
          <span className="block truncate text-sm text-muted">
            {[formatDisplayDate(transaction.occurredOn, today), transaction.merchant ? categoryName : null, account ? accountLabel(account) : null].filter(Boolean).join(' · ')}
          </span>
          {showRecordedTime && Number.isFinite(recordedDate.getTime()) && (
            <span className="block text-xs text-muted">
              {t(wasEdited ? 'Updated' : 'Added')}: <time dateTime={recordedAt}>{dateTime(recordedDate)}</time>
            </span>
          )}
        </span>
        <span className={`tabular font-semibold ${sign > 0 ? 'text-good' : 'text-ink'}`}>
          {formatBDT(sign * transaction.amountPoisha, { signed: sign > 0 })}
        </span>
      </button>
    </li>
  )
}

export function TransactionEditor({ transaction, categories, accounts, onClose, onSaved, onDeleted }: {
  transaction: Transaction | null
  categories: Category[]
  accounts: Account[]
  onClose: () => void
  onSaved: (result: TransactionResult) => void
  onDeleted: (result: DeleteResult) => void
}) {
  const { t } = useI18n()
  return (
    <Modal open={!!transaction} onClose={onClose} title={t('Edit transaction')}>
      {transaction && <EditorForm key={transaction.id} transaction={transaction} categories={categories} accounts={accounts} onClose={onClose} onSaved={onSaved} onDeleted={onDeleted} />}
    </Modal>
  )
}

function EditorForm({ transaction, categories, accounts, onClose, onSaved, onDeleted }: {
  transaction: Transaction; categories: Category[]; accounts: Account[]; onClose: () => void; onSaved: (result: TransactionResult) => void; onDeleted: (result: DeleteResult) => void
}) {
  const { t, report, dateTime, categoryLabel, accountLabel } = useI18n()
  const editedAt = new Date(transaction.updatedAt)
  const showEditedAt = editedAt.getTime() > Date.parse(transaction.createdAt)
  const [kind, setKind] = useState<Kind>(transaction.kind)
  const [amount, setAmount] = useState(poishaToInput(transaction.amountPoisha))
  const [occurredOn, setOccurredOn] = useState(transaction.occurredOn)
  const [categoryId, setCategoryId] = useState(transaction.categoryId ?? '')
  const [accountId, setAccountId] = useState(transaction.accountId ?? '')
  const [merchant, setMerchant] = useState(transaction.merchant ?? '')
  const [note, setNote] = useState(transaction.note ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  const options = categories.filter(category => category.kind === kind && (!category.isArchived || category.id === transaction.categoryId))
  const accountOptions = accounts.filter(account => !account.isArchived || account.id === transaction.accountId)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const amountPoisha = parseAmountToPoisha(amount)
    if (amountPoisha === null) return setError('Enter a positive amount with up to two decimals.')
    if (!categoryId || !options.some(option => option.id === categoryId)) return setError(`Choose an ${kind} category.`)
    if (!accountId) return setError('Choose an account.')
    setBusy(true)
    setError('')
    try {
      onSaved(await api<TransactionResult>('PATCH', `/api/transactions/${transaction.id}`, {
        kind, amountPoisha, occurredOn, categoryId, accountId, merchant: merchant.trim() || null, note: note.trim() || null,
      }))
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
      onDeleted(await api<DeleteResult>('DELETE', `/api/transactions/${transaction.id}`))
      onClose()
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div role="radiogroup" aria-label={t('Type')} className="grid grid-cols-2 gap-2">
        {(['expense', 'income'] as const).map(option => (
          <button key={option} type="button" role="radio" aria-checked={kind === option} onClick={() => { setKind(option); if (option !== kind) setCategoryId('') }}
            className={`min-h-11 rounded-xl border font-semibold capitalize ${kind === option ? 'border-brand bg-brand-soft text-brand-dark' : 'border-line'}`}>{t(option)}</button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Amount (৳)')}>{id => <input id={id} className="field tabular" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />}</Field>
        <Field label={t('Date')}>{id => <input id={id} className="field" type="date" value={occurredOn} onChange={event => event.target.value && setOccurredOn(event.target.value)} />}</Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('Category')}>{id => (
          <select id={id} className="field" value={categoryId} onChange={event => setCategoryId(event.target.value)}>
            <option value="">{t('Choose…')}</option>
            {options.map(option => <option key={option.id} value={option.id}>{categoryLabel(option)}</option>)}
          </select>
        )}</Field>
        <Field label={t('Account')}>{id => (
          <select id={id} className="field" value={accountId} onChange={event => setAccountId(event.target.value)}>
            <option value="">{t('Choose…')}</option>
            {accountOptions.map(option => <option key={option.id} value={option.id}>{accountLabel(option)}</option>)}
          </select>
        )}</Field>
      </div>
      <Field label={kind === 'expense' ? t('Where / what') : t('From')}>{id => <input id={id} className="field" value={merchant} maxLength={120} onChange={event => setMerchant(event.target.value)} />}</Field>
      <Field label={t('Note')}>{id => <input id={id} className="field" value={note} maxLength={500} onChange={event => setNote(event.target.value)} />}</Field>
      {showEditedAt && (
        <p className="text-sm text-muted">
          {t('Last updated')}: <time dateTime={transaction.updatedAt}>{dateTime(editedAt)}</time>
        </p>
      )}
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
