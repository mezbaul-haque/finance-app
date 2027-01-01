import { useI18n } from '../app/i18n'
import { Link } from '../app/Link'

export default function NotFound() {
  const { t } = useI18n()
  return (
    <div className="py-16 text-center">
      <h1 className="font-serif text-3xl">{t('Page not found')}</h1>
      <p className="mt-3"><Link to="/" className="font-semibold text-brand underline">{t('Go to quick entry')}</Link></p>
    </div>
  )
}
