import { useSyncExternalStore } from 'react'

// A minimal History API router: the app has a handful of top-level screens.

const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
window.addEventListener('popstate', notify)

export function navigate(to: string, options: { replace?: boolean } = {}) {
  if (to === window.location.pathname + window.location.search) return
  if (options.replace) window.history.replaceState(null, '', to)
  else window.history.pushState(null, '', to)
  window.scrollTo({ top: 0 })
  notify()
}

export function usePath(): string {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener) },
    () => window.location.pathname,
  )
}
