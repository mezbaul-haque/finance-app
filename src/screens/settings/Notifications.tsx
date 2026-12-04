import { useEffect, useState } from 'react'
import { useI18n } from '../../app/i18n'
import type { PushStatus, Settings as SettingsType } from '../../lib/api-types'
import { api, errorMessage } from '../../app/api'
import { useData, useStore } from '../../app/store'
import { currentSubscription, isIos, isStandalone, pushSupported, subscribeToPush } from '../../app/pwa'
import { Button, Card, Field, Notice, Toggle } from '../../components/ui'

export default function Notifications() {
  const { t, report } = useI18n()
  const data = useData()
  const { settingsChanged } = useStore()
  const settings = data.settings
  const [push, setPush] = useState<PushStatus | null>(null)
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null)

  useEffect(() => {
    api<PushStatus>('GET', '/api/push').then(setPush).catch(() => undefined)
    currentSubscription().then(subscription => setSubscribed(!!subscription)).catch(() => undefined)
  }, [])

  const update = async (patch: Partial<SettingsType>) => {
    setMessage(null)
    try {
      settingsChanged((await api<{ settings: SettingsType }>('PATCH', '/api/settings', patch)).settings)
    } catch (cause) {
      setMessage({ kind: 'error', text: errorMessage(cause) })
    }
  }

  async function enable() {
    if (!push?.publicKey) return
    setBusy(true)
    setMessage(null)
    try {
      const subscription = await subscribeToPush(push.publicKey)
      await api('POST', '/api/push/subscriptions', { endpoint: subscription.endpoint, keys: subscription.keys })
      setSubscribed(true)
      setMessage({ kind: 'success', text: 'This device will receive Finance notifications.' })
    } catch (cause) {
      setMessage({ kind: 'error', text: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  async function disable() {
    setBusy(true)
    try {
      const subscription = await currentSubscription()
      if (subscription) {
        await api('POST', '/api/push/unsubscribe', { endpoint: subscription.endpoint })
        await subscription.unsubscribe()
      }
      setSubscribed(false)
      setMessage({ kind: 'info', text: 'This device won’t receive notifications.' })
    } catch (cause) {
      setMessage({ kind: 'error', text: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  async function test() {
    setBusy(true)
    setMessage(null)
    try {
      const result = await api<{ sent: number }>('POST', '/api/push/test', {})
      setMessage(result.sent ? { kind: 'success', text: 'Test notification sent.' } : { kind: 'error', text: 'The test couldn’t be delivered. Turn notifications off and on for this device.' })
    } catch (cause) {
      setMessage({ kind: 'error', text: errorMessage(cause) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card aria-labelledby="notifications-title">
      <h2 id="notifications-title" className="mb-1 font-bold">{t('Reminders and alerts')}</h2>
      <p className="mb-3 text-sm text-muted">{t('Sent by the server on a schedule, so the app can be closed. They need the host computer to be awake and online.')}</p>
      {!push ? null : !push.publicKey ? (
        <Notice kind="warn" className="mb-3">{t('Notifications aren’t set up on the server yet (VAPID keys are missing).')}</Notice>
      ) : !pushSupported() ? (
        <Notice kind="warn" className="mb-3">{isIos() && !isStandalone() ? t('On iPhone, add Finance to your Home Screen and open it from there to turn on notifications.') : t('This browser doesn’t support notifications.')}</Notice>
      ) : (
        <div className="mb-3 flex flex-wrap gap-2">
          {subscribed ? (
            <>
              <Button onClick={() => void test()} disabled={busy}>{t('Send a test')}</Button>
              <Button variant="ghost" onClick={() => void disable()} disabled={busy}>{t('Turn off on this device')}</Button>
            </>
          ) : <Button variant="primary" onClick={() => void enable()} disabled={busy}>{t('Turn on for this device')}</Button>}
        </div>
      )}
      {message && <Notice kind={message.kind} className="mb-3">{report(message.text)}</Notice>}
      <div className="divide-y divide-line/70">
        <Toggle label={t('All notifications')} description={t('Mute everything without losing your choices below.')} checked={settings.notificationsEnabled} onChange={value => void update({ notificationsEnabled: value })} />
        <Toggle label={t('Bill reminders')} description={t('Before bills set up in Plan are due.')} checked={settings.billRemindersEnabled} disabled={!settings.notificationsEnabled} onChange={value => void update({ billRemindersEnabled: value })} />
        <Toggle label={t('Budget alerts')} description={t('At 80% of a category budget and when it’s reached.')} checked={settings.budgetAlertsEnabled} disabled={!settings.notificationsEnabled} onChange={value => void update({ budgetAlertsEnabled: value })} />
        <Toggle label={t('Recurring entries to review')} description={t('On the due date of entries without an advance reminder.')} checked={settings.recurringReviewEnabled} disabled={!settings.notificationsEnabled} onChange={value => void update({ recurringReviewEnabled: value })} />
      </div>
      <QuietHours settings={settings} onSave={update} />
    </Card>
  )
}

function QuietHours({ settings, onSave }: { settings: SettingsType; onSave: (patch: Partial<SettingsType>) => Promise<void> }) {
  const { t } = useI18n()
  const [start, setStart] = useState(settings.quietHoursStart ?? '22:00')
  const [end, setEnd] = useState(settings.quietHoursEnd ?? '07:00')
  const enabled = settings.quietHoursStart !== null
  return (
    <div className="mt-2 border-t border-line/70 pt-2">
      <Toggle label={t('Quiet hours')} description={t('Hold notifications until quiet hours end.')} checked={enabled} onChange={value => void onSave(value ? { quietHoursStart: start, quietHoursEnd: end } : { quietHoursStart: null, quietHoursEnd: null })} />
      {enabled && (
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <Field label={t('From')}>{id => <input id={id} type="time" className="field w-32" value={start} onChange={event => setStart(event.target.value)} />}</Field>
          <Field label={t('Until')}>{id => <input id={id} type="time" className="field w-32" value={end} onChange={event => setEnd(event.target.value)} />}</Field>
          <Button onClick={() => void onSave({ quietHoursStart: start, quietHoursEnd: end })} disabled={start === settings.quietHoursStart && end === settings.quietHoursEnd}>{t('Save hours')}</Button>
        </div>
      )}
    </div>
  )
}
