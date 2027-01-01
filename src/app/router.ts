import { useSyncExternalStore } from 'react'

// A minimal History API router: the app has a handful of top-level screens.

// Chat has no address, so it never appears in the browser's history. Going anywhere closes it.
let chatOpen = false

const listeners = new Set<() => void>()
const notify = () => listeners.forEach(listener => listener())
window.addEventListener('popstate', () => { chatOpen = false; notify() })

export function navigate(to: string, options: { replace?: boolean } = {}) {
  closeChat()
  if (to === window.location.pathname + window.location.search) return
  if (options.replace) window.history.replaceState(null, '', to)
  else window.history.pushState(null, '', to)
  window.scrollTo({ top: 0 })
  notify()
}

function setChat(open: boolean) {
  if (chatOpen === open) return
  chatOpen = open
  notify()
}
export const openChat = () => setChat(true)
export const closeChat = () => setChat(false)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const usePath = (): string => useSyncExternalStore(subscribe, () => window.location.pathname)
export const useChatOpen = (): boolean => useSyncExternalStore(subscribe, () => chatOpen)
