import { useState } from 'react'
import type { FormEvent } from 'react'
import { useI18n } from '../../app/i18n'
import type { Settings as SettingsType } from '../../lib/api-types'
import { parseSignedAmountToPoisha, poishaToInput } from '../../lib/money'
import { api, errorMessage } from '../../app/api'
import { useData, useStore } from '../../app/store'
import { Button, Card, Field, Notice } from '../../components/ui'

export default function SavingsBuffer() {
  const { t, money: formatBDT, report } = useI18n()
  const data = useData()
  const { settingsChanged } = useStore()
  const [value, setValue] = useState(data.settings.savingsBufferPoisha === null ? '' : poishaToInput(data.settings.savingsBufferPoisha))
  const [message, setMessage] = useState<{ kind: 'error'; text: string } | { kind: 'success'; amount: number | null } | null>(null)
  async function save(event: FormEvent) {
    event.preventDefault()
    const poisha = value.trim() === '' ? null : parseSignedAmountToPoisha(value)
    if (value.trim() !== '' && (poisha === null || poisha < 0)) return setMessage({ kind: 'error', text: 'Enter an amount, or leave it empty for no buffer.' })
    try {
      settingsChanged((await api<{ settings: SettingsType }>('PATCH', '/api/settings', { savingsBufferPoisha: poisha })).settings)
      setMessage({ kind: 'success', amount: poisha })
    } catch (cause) {
      setMessage({ kind: 'error', text: errorMessage(cause) })
    }
  }
  return (
    <Card aria-labelledby="buffer-title">
      <h2 id="buffer-title" className="mb-1 font-bold">{t('Savings buffer')}</h2>
      <p className="mb-3 text-sm text-muted">{t('The amount you want to keep untouched. Purchase checks protect it before anything else.')}</p>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <Field label={t('Buffer (৳)')} className="w-48">{id => <input id={id} className="field tabular" inputMode="decimal" value={value} placeholder={t('e.g. 100000')} onChange={event => setValue(event.target.value)} />}</Field>
        <Button type="submit" variant="primary">{t('Save')}</Button>
      </form>
      {message && <Notice kind={message.kind} className="mt-3">{message.kind === 'error' ? report(message.text) : message.amount === null
        ? t('Buffer cleared.') : t('Buffer set to {amount}.', { amount: formatBDT(message.amount) })}</Notice>}
    </Card>
  )
}
