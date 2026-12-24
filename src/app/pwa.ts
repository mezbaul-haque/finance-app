// Installation and Web Push helpers. The service worker is registered in main.tsx.

import type { PushDevice } from '../lib/api-types'
import { api } from './api'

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
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index)
  return bytes
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ?? null
}

/**
 * Whether the signed-in person gets notifications on this device. Asking also makes the
 * server drop anyone else's subscription for it, such as the previous person on a shared phone.
 */
export async function checkDevice(): Promise<boolean> {
  const subscription = await currentSubscription()
  if (!subscription) return false
  return (await api<PushDevice>('POST', '/api/push/device', { endpoint: subscription.endpoint })).subscribed
}

/** Asks for permission (opt-in) and subscribes this device. Returns the subscription JSON to store on the server. */
export async function subscribeToPush(publicKey: string): Promise<PushSubscriptionJSON> {
  if (!pushSupported()) throw new Error('This browser doesn’t support notifications. On iPhone, add Finance to your Home Screen first.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser settings.')
  const registration = await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) })
  return subscription.toJSON()
}
