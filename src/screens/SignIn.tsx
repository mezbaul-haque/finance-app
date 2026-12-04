import { LanguageButton, useI18n } from '../app/i18n'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { api, errorMessage } from '../app/api'
import { useStore } from '../app/store'
import { Button, Field, Notice } from '../components/ui'

export default function SignIn() {
  const { t } = useI18n()
  const { reload } = useStore()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('POST', '/api/auth/login', { email, password })
      setPassword('')
      await reload()
    } catch (cause) {
      setError(errorMessage(cause))
      setBusy(false)
    }
  }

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
        <h1 className="font-serif text-4xl leading-tight">{t('Welcome back.')}</h1>
        <p className="mt-2 text-white/75">{t('Sign in to your private finance workspace.')}</p>
        <form onSubmit={submit} className="mt-8 grid gap-4 rounded-2xl bg-card p-5 text-ink">
          <Field label={t('Email')}>{id => <input id={id} className="field" type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />}</Field>
          <Field label={t('Password')}>{id => <input id={id} className="field" type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />}</Field>
          {error && <Notice kind="error">{t(error)}</Notice>}
          <Button type="submit" variant="primary" size="lg" disabled={busy}>{busy ? t('Signing in…') : t('Sign in')}</Button>
        </form>
        <p className="mt-6 text-sm text-white/60">{t('This is a private app with one owner account. There is no public sign-up.')}</p>
      </div>
    </main>
  )
}
