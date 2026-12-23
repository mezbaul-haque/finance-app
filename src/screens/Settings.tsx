import { useI18n } from '../app/i18n'
import { lazy, Suspense, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import type { Category, Kind } from '../lib/api-types'
import { api, errorMessage } from '../app/api'
import { useData, useStore } from '../app/store'
import { perfSamples } from '../app/perf'
import { canPromptInstall, currentSubscription, isIos, isStandalone, onInstallChange, promptInstall } from '../app/pwa'
import { Button, Card, Notice, PageTitle } from '../components/ui'
import Notifications from './settings/Notifications'
import SavingsBuffer from './settings/SavingsBuffer'
import Accounts from './settings/Accounts'
import Account from './settings/Account'

// Only owners who manage people load this.
const PeoplePanel = lazy(() => import('../components/PeoplePanel'))

export default function Settings() {
  const { t } = useI18n()
  const data = useData()
  const { signedOut } = useStore()
  const [signingOut, setSigningOut] = useState(false)
  return (
    <>
      <PageTitle title={t('Settings')} eyebrow={data.user.email} />
      <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-2 lg:items-start">
        <div className="grid min-w-0 gap-4">
          <Install />
          <Notifications />
          <SavingsBuffer />
          <Account />
        </div>
        <div className="grid min-w-0 gap-4">
          <Accounts />
          <Categories />
          <Card aria-labelledby="data-title">
            <h2 id="data-title" className="mb-2 font-bold">{t('Your data')}</h2>
            <p className="mb-3 text-sm text-muted">{t('Download every record as JSON for safekeeping. Server backups are separate and run on the host.')}</p>
            <a href="/api/export" download className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 font-semibold hover:border-brand/50">{t('Export JSON')}</a>
          </Card>
          {data.peopleAdmin && <Suspense fallback={null}><PeoplePanel base={data.peopleAdmin} /></Suspense>}
          <Performance />
          <Card>
            <Button variant="danger" disabled={signingOut} onClick={async () => {
              setSigningOut(true)
              // Forget this device's notifications too, so the next person on it doesn't get them.
              const subscription = await currentSubscription().catch(() => null)
              await api('POST', '/api/auth/logout', subscription ? { endpoint: subscription.endpoint } : {}).catch(() => undefined)
              await subscription?.unsubscribe().catch(() => undefined)
              signedOut()
            }}>{signingOut ? t('Signing out…') : t('Sign out')}</Button>
          </Card>
        </div>
      </div>
    </>
  )
}

function Install() {
  const { t } = useI18n()
  const canInstall = useSyncExternalStore(onInstallChange, canPromptInstall)
  const standalone = isStandalone()
  return (
    <Card aria-labelledby="install-title">
      <h2 id="install-title" className="mb-2 font-bold">{t('Install on your phone')}</h2>
      {standalone ? <p className="text-sm text-muted">{t('Finance is running as an installed app.')}</p> : canInstall ? (
        <>
          <p className="mb-3 text-sm text-muted">{t('Add Finance to your home screen so it opens like an app.')}</p>
          <Button variant="primary" onClick={() => void promptInstall()}>{t('Install Finance')}</Button>
        </>
      ) : isIos() ? (
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>{t('Open this page in Safari.')}</li>
          <li>{t('Tap the Share button, then')} <strong>{t('Add to Home Screen')}</strong>.</li>
          <li>{t('Open Finance from the new icon. Notifications on iPhone work only from there.')}</li>
        </ol>
      ) : (
        <p className="text-sm text-muted">{t('In Chrome on Android, open the ⋮ menu and choose')} <strong>{t('Install app')}</strong> {t('or')} <strong>{t('Add to Home screen')}</strong>.</p>
      )}
    </Card>
  )
}

function Categories() {
  const { t, report, categoryLabel } = useI18n()
  const data = useData()
  const { categoryChanged } = useStore()
  const [kind, setKind] = useState<Kind>('expense')
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const list = data.categories.filter(category => category.kind === kind)

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    setError('')
    try {
      const colors = ['#0f766e', '#be123c', '#4338ca', '#a16207', '#15803d', '#7e22ce', '#0369a1', '#c2410c']
      categoryChanged((await api<{ category: Category }>('POST', '/api/categories', { name: name.trim(), kind, color: colors[data.categories.length % colors.length] })).category)
      setName('')
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function update(category: Category, patch: Partial<Category>) {
    setError('')
    try {
      categoryChanged((await api<{ category: Category }>('PATCH', `/api/categories/${category.id}`, patch)).category)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  return (
    <Card aria-labelledby="categories-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="categories-title" className="font-bold">{t('Categories')}</h2>
        <div role="radiogroup" aria-label={t('Category type')} className="inline-flex rounded-full bg-paper p-1 text-sm">
          {(['expense', 'income'] as const).map(option => (
            <button key={option} type="button" role="radio" aria-checked={kind === option} onClick={() => setKind(option)}
              className={`min-h-8 rounded-full px-3 font-semibold capitalize ${kind === option ? 'bg-card shadow-sm' : 'text-muted'}`}>{t(option)}</button>
          ))}
        </div>
      </div>
      <ul className="grid gap-1">
        {list.map(category => (
          <li key={category.id} className={`flex items-center gap-2 ${category.isArchived ? 'opacity-55' : ''}`}>
            <input type="color" aria-label={t('Colour for {name}', { name: categoryLabel(category) })} value={category.color} onChange={event => void update(category, { color: event.target.value })} className="size-8 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
            <input aria-label={t('Name for {name}', { name: categoryLabel(category) })} defaultValue={category.name} maxLength={80} className="field min-h-9! py-1!"
              onBlur={event => { const value = event.target.value.trim(); if (value && value !== category.name) void update(category, { name: value }); else event.target.value = category.name }} />
            <button type="button" className="min-h-9 shrink-0 rounded-lg px-2 text-sm font-semibold text-brand hover:bg-brand-soft" onClick={() => void update(category, { isArchived: !category.isArchived })}>
              {category.isArchived ? t('Restore') : t('Archive')}<span className="sr-only"> {categoryLabel(category)}</span>
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 flex gap-2">
        <label className="sr-only" htmlFor="new-category">{t(kind === 'expense' ? 'New expense category' : 'New income category')}</label>
        <input id="new-category" className="field" value={name} maxLength={80} placeholder={t(kind === 'expense' ? 'New expense category' : 'New income category')} onChange={event => setName(event.target.value)} />
        <Button type="submit">{t('Add')}</Button>
      </form>
      {error && <Notice kind="error" className="mt-3">{report(error)}</Notice>}
      <p className="mt-2 text-xs text-muted">{t('Archived categories keep their history but leave quick entry.')}</p>
    </Card>
  )
}

function Performance() {
  const { t } = useI18n()
  const samples = perfSamples()
  return (
    <Card aria-labelledby="perf-title">
      <h2 id="perf-title" className="mb-2 font-bold">{t('Performance on this device')}</h2>
      {samples.length ? (
        <ul className="grid gap-1 text-sm">
          {samples.slice(-8).map((sample, index) => <li key={index} className="flex justify-between gap-3"><span className="text-muted">{t(sample.name)}</span><span className="tabular font-semibold">{t('{value} ms', { value: sample.ms })}</span></li>)}
        </ul>
      ) : <p className="text-sm text-muted">{t('Timings appear after the app opens and you save an entry.')}</p>}
    </Card>
  )
}
