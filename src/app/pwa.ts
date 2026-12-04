// Installation and Web Push helpers. The service worker is registered in main.tsx.

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let deferredPrompt: InstallPromptEvent | null = null
const listeners = new Set<() => void>()

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  deferredPrompt = event as InstallPromptEvent
  listeners.forEach(listener => listener())
})
window.addEventListener('appinstalled', () => {
  deferredPrompt = null
  listeners.forEach(listener => listener())
})

export const onInstallChange = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const canPromptInstall = () => deferredPrompt !== null

export async function promptInstall(): Promise<boolean> {
  if (!deferredPrompt) return false
  await deferredPrompt.prompt()
  const { outcome } = await deferredPrompt.userChoice
  deferredPrompt = null
  listeners.forEach(listener => listener())
  return outcome === 'accepted'
}

export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
