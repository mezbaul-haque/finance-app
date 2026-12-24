import { useI18n } from '../../app/i18n'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, errorMessage } from '../../app/api'
import { currentSubscription } from '../../app/pwa'
import { useData, useStore } from '../../app/store'
import { Button, Card, Field, Modal, Notice } from '../../components/ui'

/** Change your password (every account) and, for members, delete your own account. */
export default function Account() {
  const { t } = useI18n()
  const data = useData()
  const [deleting, setDeleting] = useState(false)
  return (
    <Card aria-labelledby="account-title">
      <h2 id="account-title" className="mb-2 font-bold">{t('Your account')}</h2>
      <ChangePassword email={data.user.email} />
      {data.canDeleteAccount && (
        <div className="mt-4 border-t border-line pt-4">
          <p className="mb-2 text-sm text-muted">{t('Deleting your account removes every record in it. Export your data first if you want a copy.')}</p>
          <Button variant="danger" onClick={() => setDeleting(true)}>{t('Delete my account')}</Button>
        </div>
      )}
      <Modal open={deleting} onClose={() => setDeleting(false)} title={t('Delete your account?')}>
        {deleting && <DeleteAccount onCancel={() => setDeleting(false)} />}
      </Modal>
    </Card>
  )
}

function ChangePassword({ email }: { email: string }) {
  const { t } = useI18n()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (next !== repeat) { setResult({ kind: 'error', text: 'The new passwords don’t match.' }); return }
    setBusy(true)
    setResult(null)
    try {
      const subscription = await currentSubscription().catch(() => null)
      await api('POST', '/api/account/password', { currentPassword: current, newPassword: next, ...(subscription ? { endpoint: subscription.endpoint } : {}) })
      setCurrent('')
      setNext('')
      setRepeat('')
      setResult({ kind: 'success', text: 'Password changed. Your other devices are signed out.' })
    } catch (cause) {
      setResult({ kind: 'error', text: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} aria-labelledby="password-title" className="grid gap-3">
      <h3 id="password-title" className="font-semibold">{t('Change password')}</h3>
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <Field label={t('Current password')}>{id => <input id={id} className="field" type="password" autoComplete="current-password" required value={current} onChange={event => setCurrent(event.target.value)} />}</Field>
      <Field label={t('New password')} hint={t('At least 10 characters.')}>{(id, hint) => <input id={id} aria-describedby={hint} className="field" type="password" autoComplete="new-password" minLength={10} required value={next} onChange={event => setNext(event.target.value)} />}</Field>
      <Field label={t('Repeat new password')}>{id => <input id={id} className="field" type="password" autoComplete="new-password" minLength={10} required value={repeat} onChange={event => setRepeat(event.target.value)} />}</Field>
      {result && <Notice kind={result.kind}>{t(result.text)}</Notice>}
      <Button type="submit" disabled={busy}>{busy ? t('Saving…') : t('Change password')}</Button>
    </form>
  )
}

function DeleteAccount({ onCancel }: { onCancel: () => void }) {
  const { t } = useI18n()
  const { signedOut } = useStore()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('POST', '/api/account/delete', { password })
      // The server already removed this device's subscription with the account.
      await (await currentSubscription().catch(() => null))?.unsubscribe().catch(() => undefined)
      signedOut()
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3">
      <p className="text-sm">{t('Every account, entry, budget, plan and goal you recorded will be deleted. This can’t be undone.')}</p>
      <a href="/api/export" download className="font-semibold text-brand underline">{t('Export JSON first')}</a>
      <Field label={t('Your password')}>{id => <input id={id} className="field" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />}</Field>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" disabled={busy}>{t('Delete everything')}</Button>
        <Button variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </form>
  )
}
