import { Component } from 'react'
import type { ReactNode } from 'react'
import { useI18n } from '../app/i18n'
import { Button } from './ui'

/** Shows a way out instead of a blank page when a screen fails to load or breaks. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <Failed /> : this.props.children }
}

function Failed() {
  const { t } = useI18n()
  return (
    <main className="grid min-h-svh place-items-center p-6 text-center">
      <div className="grid max-w-sm gap-4">
        <h1 className="font-serif text-3xl">{t('This screen couldn’t load')}</h1>
        <p className="text-muted">{t('Finance may have been updated. Reload to get the latest version. Your saved records are safe.')}</p>
        <Button variant="primary" onClick={() => window.location.reload()}>{t('Reload')}</Button>
      </div>
    </main>
  )
}
