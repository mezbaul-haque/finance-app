import { useI18n } from '../app/i18n'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { api, errorMessage } from '../app/api'
import type { CreatedLink, PeopleAdminBase, PeopleList, Person } from '../lib/api-types'
import { Button, Card, EmptyState, Field, Modal, Notice } from './ui'

/**
 * Invite, reset and remove people. `base` is '/api/admin' on a copy with members,
 * or '/api/remote-admin' when this copy manages another copy's members. Both have
 * the same paths and shapes, so the panel works the same either way.
 */
export default function PeoplePanel({ base }: { base: PeopleAdminBase }) {
  const { t } = useI18n()
  const [list, setList] = useState<PeopleList | null>(null)
  const [loadError, setLoadError] = useState('')
  const [created, setCreated] = useState<{ result: CreatedLink; kind: 'invite' | 'reset' } | null>(null)
  const [acting, setActing] = useState<{ person: Person; action: 'reset' | 'remove' } | null>(null)
  const [notice, setNotice] = useState('')

  const load = useCallback(() => api<PeopleList>('GET', `${base}/people`)
    .then(result => { setList(result); setLoadError('') })
    .catch(cause => setLoadError(errorMessage(cause))), [base])
  useEffect(() => { void load() }, [load])

  const remote = base === '/api/remote-admin'
  return (
    <Card aria-labelledby="people-title">
      <h2 id="people-title" className="font-bold">{t('People')}</h2>
      <p className="mb-3 text-sm text-muted">
        {remote ? t('Members of the Finance copy this account manages. You see their names and emails, never their records.') : t('People you invited each have their own private account here.')}
      </p>
      {notice && <Notice kind="success" className="mb-3">{t(notice)}</Notice>}
      {loadError ? (
        <div className="grid gap-3">
          <Notice kind="error">{t(loadError)}</Notice>
          <Button onClick={() => void load()}>{t('Try again')}</Button>
        </div>
      ) : !list ? (
        <p role="status" className="py-4 text-sm text-muted">{t('Loading…')}</p>
      ) : (
        <div className="grid gap-5">
          <InviteForm base={base} onCreated={result => { setNotice(''); setCreated({ result, kind: 'invite' }); void load() }} />
          <PendingLinks base={base} list={list} onChanged={message => { setNotice(message); void load() }} />
          <PeopleListView list={list} onAct={(person, action) => { setNotice(''); setActing({ person, action }) }} />
        </div>
      )}
      <Modal open={!!created} onClose={() => setCreated(null)} title={created?.kind === 'reset' ? t('Password reset link') : t('Invitation link')}>
        {created && <CreatedLinkView created={created.result} onDone={() => setCreated(null)} />}
      </Modal>
      <Modal open={!!acting} onClose={() => setActing(null)} title={acting?.action === 'remove' ? t('Remove this person?') : t('Make a password reset link')}>
        {acting && (
          <ConfirmAction base={base} person={acting.person} action={acting.action} onCancel={() => setActing(null)} onDone={result => {
            setActing(null)
            if (result) setCreated({ result, kind: 'reset' })
            else setNotice('Removed, with all of their records.')
            void load()
          }} />
        )}
      </Modal>
    </Card>
  )
}

function InviteForm({ base, onCreated }: { base: PeopleAdminBase; onCreated: (result: CreatedLink) => void }) {
  const { t } = useI18n()
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await api<CreatedLink>('POST', `${base}/invites`, { email: email.trim(), displayName: name.trim() || null })
      setEmail('')
      setName('')
      onCreated(result)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} aria-labelledby="invite-title" className="grid gap-3 rounded-xl bg-paper p-3">
      <h3 id="invite-title" className="font-semibold">{t('Invite someone')}</h3>
      <Field label={t('Their email')}>{id => <input id={id} className="field" type="email" autoComplete="off" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />}</Field>
      <Field label={t('Their name (optional)')}>{id => <input id={id} className="field" autoComplete="off" maxLength={80} value={name} onChange={event => setName(event.target.value)} />}</Field>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <Button type="submit" variant="primary" disabled={busy}>{busy ? t('Creating…') : t('Create invitation link')}</Button>
      <p className="text-xs text-muted">{t('Finance doesn’t send email. You send the link yourself, for example by WhatsApp. It works once and expires after 7 days.')}</p>
    </form>
  )
}

/** A new link, shown once: copy or share it, then it can't be seen again. */
function CreatedLinkView({ created, onDone }: { created: CreatedLink; onDone: () => void }) {
  const { t, dateTime } = useI18n()
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const canShare = typeof navigator.share === 'function'
  async function copy() {
    try {
      await navigator.clipboard.writeText(created.url)
      setCopied(true)
    } catch {
      setError('Couldn’t copy. Select the link and copy it yourself.')
    }
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm">{t('Send this link to {email} yourself. It works once and expires {date}.', { email: created.link.email, date: dateTime(new Date(created.link.expiresAt)) })}</p>
      <Field label={t('Link')}>{id => <input id={id} className="field font-mono text-sm" readOnly value={created.url} onFocus={event => event.target.select()} />}</Field>
      <Notice kind="warn">{t('This is the only time the link is shown. Anyone with it can use it, so send it only to this person.')}</Notice>
      {copied && <Notice kind="success">{t('Copied.')}</Notice>}
      {error && <Notice kind="error">{t(error)}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void copy()}>{t('Copy link')}</Button>
        {canShare && <Button onClick={() => void navigator.share({ url: created.url }).catch(() => undefined)}>{t('Share…')}</Button>}
        <Button variant="ghost" onClick={onDone}>{t('Done')}</Button>
      </div>
    </div>
  )
}

function PendingLinks({ base, list, onChanged }: { base: PeopleAdminBase; list: PeopleList; onChanged: (message: string) => void }) {
  const { t, dateTime } = useI18n()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  async function revoke(id: string) {
    setBusy(id)
    setError('')
    try {
      await api('DELETE', `${base}/links/${id}`)
      onChanged('The link no longer works.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(null)
    }
  }
  return (
    <section aria-labelledby="pending-title">
      <h3 id="pending-title" className="mb-1 font-semibold">{t('Waiting to be used')}</h3>
      {error && <Notice kind="error" className="mb-2">{t(error)}</Notice>}
      {list.links.length === 0 ? <EmptyState>{t('No links are waiting.')}</EmptyState> : (
        <ul className="divide-y divide-line/70">
          {list.links.map(link => (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="min-w-0">
                <span className="block font-semibold break-all">{link.displayName ? `${link.displayName} · ${link.email}` : link.email}</span>
                <span className="block text-sm text-muted">{link.purpose === 'invite' ? t('Invitation') : t('Password reset')} · {t('Expires {date}', { date: dateTime(new Date(link.expiresAt)) })}</span>
              </span>
              <Button size="sm" variant="danger" disabled={busy === link.id} onClick={() => void revoke(link.id)} aria-label={t('Revoke link for {email}', { email: link.email })}>{t('Revoke')}</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function PeopleListView({ list, onAct }: { list: PeopleList; onAct: (person: Person, action: 'reset' | 'remove') => void }) {
  const { t, dateTime } = useI18n()
  return (
    <section aria-labelledby="members-title">
      <h3 id="members-title" className="mb-1 font-semibold">{t('People with accounts')}</h3>
      <ul className="divide-y divide-line/70">
        {list.people.map(person => (
          <li key={person.id} className="grid gap-2 py-2.5">
            <span className="min-w-0">
              <span className="block font-semibold break-all">{person.displayName ? `${person.displayName} · ${person.email}` : person.email}</span>
              <span className="block text-sm text-muted">
                {person.role === 'owner' ? `${t('Owner')} · ` : ''}
                {person.lastSeenAt ? t('Last seen {date}', { date: dateTime(new Date(person.lastSeenAt)) }) : t('Not signed in yet')}
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => onAct(person, 'reset')} aria-label={t('Reset link for {email}', { email: person.email })}>{t('Reset link')}</Button>
              {person.role === 'member' && <Button size="sm" variant="danger" onClick={() => onAct(person, 'remove')} aria-label={t('Remove {email}', { email: person.email })}>{t('Remove')}</Button>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Resets and removals need your own password again; a removal also needs their email typed. */
function ConfirmAction({ base, person, action, onCancel, onDone }: {
  base: PeopleAdminBase; person: Person; action: 'reset' | 'remove'; onCancel: () => void; onDone: (result: CreatedLink | null) => void
}) {
  const { t } = useI18n()
  const [password, setPassword] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const remove = action === 'remove'
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (remove && typed.trim().toLowerCase() !== person.email) { setError('Type their email exactly to confirm.'); return }
    setBusy(true)
    setError('')
    try {
      if (remove) {
        await api('POST', `${base}/people/${person.id}/remove`, { password })
        onDone(null)
      } else {
        onDone(await api<CreatedLink>('POST', `${base}/people/${person.id}/reset-link`, { password }))
      }
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3">
      <p className="text-sm">
        {remove
          ? t('{email} and every record in their account will be deleted. This can’t be undone.', { email: person.email })
          : t('A new link lets {email} choose a new password. It works once, expires after 24 hours, and replaces any earlier reset link.', { email: person.email })}
      </p>
      {remove && <Field label={t('Type their email to confirm')}>{id => <input id={id} className="field" autoComplete="off" value={typed} onChange={event => setTyped(event.target.value)} />}</Field>}
      <Field label={t('Your password')}>{id => <input id={id} className="field" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />}</Field>
      {error && <Notice kind="error">{t(error)}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={remove ? 'danger' : 'primary'} disabled={busy}>{remove ? t('Remove and delete records') : t('Make reset link')}</Button>
        <Button variant="ghost" onClick={onCancel}>{t('Cancel')}</Button>
      </div>
    </form>
  )
}
