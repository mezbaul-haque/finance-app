import { useI18n } from '../app/i18n'
import type { Bootstrap } from '../lib/api-types'
import { pickTip, REASON_TEXT } from '../lib/tips'
import { api } from '../app/api'
import { useStore } from '../app/store'
import { Card } from './ui'

/** One tip from published guidance, chosen by what's in your records, with its source. */
export function TipCard({ data }: { data: Bootstrap }) {
  const { t, language } = useI18n()
  const { patch } = useStore()
  const picked = pickTip(data, data.dismissedTips)
  if (!picked) return null
  const { tip, reason } = picked
  const hide = () => {
    patch(current => ({ ...current, dismissedTips: [...current.dismissedTips, tip.id] }))
    void api('POST', '/api/tips/dismiss', { id: tip.id }).catch(() => undefined)
  }
  return (
    <Card aria-labelledby="tip-title">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 id="tip-title" className="font-bold">{t('Tip')}</h2>
        <button type="button" onClick={hide} className="text-sm font-semibold text-brand underline-offset-2 hover:underline">{t('Hide this tip')}</button>
      </div>
      <figure>
        <blockquote className="border-l-4 border-brand/40 pl-3 text-ink" lang={language === 'bn' ? 'bn' : 'en'}>
          “{language === 'bn' ? tip.quoteBn : tip.quote}”
        </blockquote>
        <figcaption className="mt-2 text-sm text-muted">
          — <a href={tip.source.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand underline">{tip.source.publisher}</a>
          {language === 'bn' && <span> · {t('Translated from English')}</span>}
        </figcaption>
      </figure>
      {language === 'bn' && (
        <details className="mt-1 text-sm text-muted">
          <summary className="cursor-pointer">{t('Original text')}</summary>
          <p lang="en" className="mt-1">“{tip.quote}”</p>
        </details>
      )}
      <p className="mt-2 text-xs text-muted">{t(REASON_TEXT[reason])} {t('General guidance from the source, not advice for your situation.')}</p>
    </Card>
  )
}
