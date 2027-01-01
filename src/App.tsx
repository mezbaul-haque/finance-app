import { LanguageButton, LanguageProvider, useI18n } from './app/i18n'
import { lazy, Suspense, useEffect, useRef } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { closeChat, openChat, useChatOpen, usePath } from './app/router'
import { Link } from './app/Link'
import { StoreProvider, useStore } from './app/store'
import Home from './screens/Home'
import SignIn from './screens/SignIn'
import { Button, Spinner } from './components/ui'
import ErrorBoundary from './components/ErrorBoundary'
import NotFound from './components/NotFound'

// Everything except quick entry loads on demand, so the first screen stays small.
const Activity = lazy(() => import('./screens/Activity'))
const Insights = lazy(() => import('./screens/Insights'))
const Plan = lazy(() => import('./screens/Plan'))
const Decide = lazy(() => import('./screens/Decide'))
const Settings = lazy(() => import('./screens/Settings'))
// Opened by ten taps on the logo; nothing links to it, and it has no address.
const Chat = lazy(() => import('./screens/Chat'))
// Opened from an invitation or reset link, signed in or not.
const Join = lazy(() => import('./screens/Join'))

const GEAR = 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'

const NAV = [
  { to: '/', label: 'Add', icon: 'M12 5v14M5 12h14' },
  { to: '/activity', label: 'Activity', icon: 'M4 6h16M4 12h16M4 18h10' },
  { to: '/insights', label: 'Insights', icon: 'M5 20V10M12 20V4M19 20v-7' },
  { to: '/plan', label: 'Plan', icon: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' },
  { to: '/decide', label: 'Decide', icon: 'M12 3l2.5 5.5L20 9.5l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-1z' },
]

/**
 * The phone tab bar has room for about one short word per tab. Bangla names that
 * don't fit get a shorter tab form ("<label> (tab)" in bn.ts) that is part of the
 * full name, which stays the link's accessible name.
 */
function useTabLabel() {
  const { t } = useI18n()
  return (label: string) => {
    const key = `${label} (tab)`
    const short = t(key)
    return short === key ? t(label) : short
  }
}

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
}

function Shell({ children, badge }: { children: ReactNode; badge: number }) {
  const { t, number } = useI18n()
  const tabLabel = useTabLabel()
  const address = usePath()
  // No tab is the current one while chat is open.
  const path = useChatOpen() ? '' : address
  return (
    <div className="min-h-svh lg:grid lg:grid-cols-[220px_minmax(0,1fr)]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-lg focus:bg-card focus:p-2">{t('Skip to content')}</a>
      <aside className="hidden border-r border-line bg-card/60 px-4 py-6 lg:block">
        <div className="flex items-center justify-between gap-2"><Brand /><LanguageButton /></div>
        <nav aria-label={t('Main')} className="mt-8 grid gap-1">
          {[...NAV, { to: '/settings', label: t('Settings'), icon: GEAR }].map(item => (
            <Link key={item.to} to={item.to} aria-current={path === item.to ? 'page' : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-xl px-3 font-semibold ${path === item.to ? 'bg-brand-soft text-brand-dark' : 'text-muted hover:bg-paper hover:text-ink'}`}>
              <Icon path={item.icon} />{t(item.label)}
              {item.to === '/plan' && badge > 0 && <span className="ml-auto rounded-full bg-warn px-2 text-xs text-white">{number(badge)}</span>}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="flex min-h-svh flex-col">
        <header className="safe-top sticky top-0 z-20 border-b border-line/70 bg-paper/90 backdrop-blur lg:hidden">
          <div className="flex h-14 items-center justify-between px-4">
            <Brand />
            <div className="flex items-center gap-2">
              <LanguageButton />
              <Link to="/settings" aria-label={t('Settings')} aria-current={path === '/settings' ? 'page' : undefined} className="grid size-11 place-items-center rounded-full text-muted hover:bg-card">
                <Icon path={GEAR} />
              </Link>
            </div>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-5xl flex-1 px-4 pt-4 pb-28 sm:px-6 lg:px-10 lg:pt-10 lg:pb-12">{children}</main>
        <nav aria-label={t('Main')} className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-card/95 backdrop-blur lg:hidden">
          <ul className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${NAV.length}, minmax(0, 1fr))` }}>
            {NAV.map(item => (
              <li key={item.to}>
                <Link to={item.to} aria-current={path === item.to ? 'page' : undefined} aria-label={t(item.label)}
                  className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-xs font-semibold ${path === item.to ? 'text-brand' : 'text-muted'}`}>
                  <Icon path={item.icon} />
                  <span className="max-w-full truncate leading-tight" data-tab-label>{tabLabel(item.label)}</span>
                  {item.to === '/plan' && badge > 0 && <span className="absolute top-1.5 right-[calc(50%-18px)] grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] text-white">{number(badge)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  )
}

const CHAT_TAPS = 10
const CHAT_TAPS_MS = 5000

function Brand() {
  const taps = useRef<number[]>([])
  function countTap(event: MouseEvent) {
    const now = Date.now()
    taps.current = [...taps.current.filter(at => now - at < CHAT_TAPS_MS), now]
    if (taps.current.length < CHAT_TAPS) return
    taps.current = []
    event.preventDefault()
    openChat()
  }
  return (
    <Link to="/" onClick={countTap} className="touch-manipulation inline-flex items-center gap-2 text-xl font-bold tracking-tight text-ink">
      <span className="grid size-8 place-items-center rounded-full bg-accent font-serif text-2xl text-forest italic" aria-hidden="true">ƒ</span>
      finance
    </Link>
  )
}

function Screens() {
  const { t } = useI18n()
  const { state, reload } = useStore()
  const path = usePath()
  const chatOpen = useChatOpen()
  // Whoever signs in next on this device starts on an ordinary screen.
  useEffect(() => { if (state.status === 'signed-out') closeChat() }, [state.status])

  if (path === '/join') return <Suspense fallback={<Spinner />}><Join /></Suspense>
  if (state.status === 'signed-out') return <SignIn />
  if (state.status === 'error') {
    return (
      <main className="grid min-h-svh place-items-center p-6 text-center">
        <div className="grid max-w-sm gap-4">
          <h1 className="font-serif text-3xl">{t('Finance couldn’t load')}</h1>
          <p className="text-muted">{t(state.message)}</p>
          <Button variant="primary" onClick={() => void reload()}>{t('Try again')}</Button>
        </div>
      </main>
    )
  }

  const data = state.status === 'ready' ? state.data : null
  if (chatOpen && data) return <Shell badge={data.dueReviewCount}><Suspense fallback={<Spinner />}><Chat /></Suspense></Shell>
  // Quick entry renders immediately, before data arrives, so the amount field is usable at once.
  if (path === '/' || !data) {
    return <Shell badge={data?.dueReviewCount ?? 0}>{path === '/' ? <Home data={data} /> : <Spinner />}</Shell>
  }
  const screens: Record<string, ReactNode> = {
    '/activity': <Activity />,
    '/insights': <Insights />,
    '/plan': <Plan />,
    '/decide': <Decide />,
    '/settings': <Settings />,
  }
  return (
    <Shell badge={data.dueReviewCount}>
      <Suspense fallback={<Spinner />}>
        {screens[path] ?? <NotFound />}
      </Suspense>
    </Shell>
  )
}

export default function App() {
  return (
    <LanguageProvider>
      <StoreProvider>
        <ErrorBoundary><Screens /></ErrorBoundary>
      </StoreProvider>
    </LanguageProvider>
  )
}
