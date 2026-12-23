import { LanguageButton, useI18n } from '../app/i18n'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { api, ApiError, errorMessage } from '../app/api'
import { navigate } from '../app/router'
import { useStore } from '../app/store'
import type { LinkInfo } from '../lib/api-types'
import { Button, Field, Notice } from '../components/ui'

// The token arrives in the URL fragment (/join#<token>), which browsers never send to
// the server. It is moved to this tab's session storage and cleared from the address
// bar, so it isn't left in history or shown over someone's shoulder.
const STORAGE_KEY = 'finance-join-token'

function takeToken(): string | null {
  const fromHash = window.location.hash.slice(1)
  if (fromHash) {
    sessionStorage.setItem(STORAGE_KEY, fromHash)
    window.history.replaceState(null, '', '/join')
  }
  return sessionStorage.getItem(STORAGE_KEY)
}

const INVALID = 'This link has expired or was already used. Ask for a new one.'

export default function Join() {
  const { t, dateTime } = useI18n()
  const { reload } = useStore()
  const [token] = useState(takeToken)
  const [info, setInfo] = useState<LinkInfo | null>(null)
  const [problem, setProblem] = useState(token ? '' : INVALID)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) return
    api<LinkInfo>('POST', '/api/links/inspect', { token })
      .then(result => { setInfo(result); setName(result.displayName ?? '') })
      // Off on this copy (401/404) reads the same as a used link: there's nothing to join.
      .catch(cause => setProblem(cause instanceof ApiError && [401, 404].includes(cause.status) ? INVALID : errorMessage(cause)))
  }, [token])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (password !== repeat) { setError('The passwords don’t match.'); return }
    setBusy(true)
    setError('')
    try {
      await api('POST', '/api/links/accept', { token, password, ...(info?.purpose === 'invite' ? { displayName: name.trim() || null } : {}) })
      sessionStorage.removeItem(STORAGE_KEY)
      navigate('/', { replace: true })
      await reload()
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'link_invalid') { sessionStorage.removeItem(STORAGE_KEY); setProblem(INVALID) }
      else setError(errorMessage(cause))
      setBusy(false)
    }
  }

  const invite = info?.purpose === 'invite'
  return (
    <main className="grid min-h-svh bg-forest px-5 py-10 text-white sm:place-items-center">
      <div className="mx-auto w-full max-w-sm">
        <div className="mb-10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xl font-bold">
            <span className="grid size-9 place-items-center rounded-full bg-accent font-serif text-2xl text-forest italic" aria-hidden="true">ƒ</span>
            finance
          </div>
          <LanguageButton className="focus-visible:outline-accent" />
        </div>
        {problem ? (
          <>
            <h1 className="font-serif text-4xl leading-tight">{t('This link doesn’t work')}</h1>
            <div className="mt-6 grid gap-4 rounded-2xl bg-card p-5 text-ink">
              <Notice kind="error">{t(problem)}</Notice>
              <a href="/" className="font-semibold text-brand underline">{t('Go to sign in')}</a>
            </div>
          </>
        ) : !info ? (
          <p role="status" className="text-white/75">{t('Checking your link…')}</p>
        ) : (
          <>
            <h1 className="font-serif text-4xl leading-tight">{invite ? t('Set up your account') : t('Choose a new password')}</h1>
            <p className="mt-2 text-white/75">{invite ? t('You were invited to Finance. Your records stay in your own account.') : t('Your old password stops working, and you’re signed out everywhere else.')}</p>
            <form onSubmit={submit} className="mt-8 grid gap-4 rounded-2xl bg-card p-5 text-ink">
              <div className="grid gap-1.5">
                <span className="text-sm font-semibold">{t('Email')}</span>
                {/* Read-only text plus a hidden username field, so password managers save the right account. */}
                <span className="break-all">{info.email}</span>
                <input type="email" autoComplete="username" value={info.email} readOnly hidden />
              </div>
              {invite && <Field label={t('Your name (optional)')}>{id => <input id={id} className="field" autoComplete="name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />}</Field>}
              <Field label={t('New password')} hint={t('At least 10 characters.')}>{(id, hint) => <input id={id} aria-describedby={hint} className="field" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={event => setPassword(event.target.value)} />}</Field>
              <Field label={t('Repeat password')}>{id => <input id={id} className="field" type="password" autoComplete="new-password" minLength={10} required value={repeat} onChange={event => setRepeat(event.target.value)} />}</Field>
              {error && <Notice kind="error">{t(error)}</Notice>}
              <Button type="submit" variant="primary" size="lg" disabled={busy}>{busy ? t('Saving…') : invite ? t('Create account') : t('Save new password')}</Button>
              <p className="text-xs text-muted">{t('This link expires {date}.', { date: dateTime(new Date(info.expiresAt)) })}</p>
            </form>
            <p className="mt-6 text-sm text-white/60">{t('The person who runs this server can technically read your records.')}</p>
          </>
        )}
      </div>
    </main>
  )
}
