/// <reference lib="webworker" />
// Finance service worker: precaches the built static files so the app shell opens
// quickly (and offline), and shows push notifications. API responses are private
// and are never cached here: /api/ requests always go straight to the network.

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] }

const manifest = self.__WB_MANIFEST
const version = manifest.map(entry => `${entry.url}@${entry.revision ?? ''}`).join('|')
let hash = 0
for (let index = 0; index < version.length; index++) hash = (hash * 31 + version.charCodeAt(index)) | 0
const CACHE = `finance-static-${(hash >>> 0).toString(36)}`
// The plugin can list a file twice (icons, manifest); cache.addAll rejects duplicates.
const urls = [...new Set(manifest.map(entry => new URL(entry.url, self.location.origin).pathname))]
const SHELL = '/index.html'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(urls)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('finance-static-') && key !== CACHE) await caches.delete(key)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // Network first so a new version shows up at once; the cached shell covers offline starts.
    event.respondWith(fetch(request).catch(async () => (await caches.match(SHELL, { cacheName: CACHE })) ?? Response.error()))
    return
  }
  if (urls.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then(cached => cached ?? fetch(request)))
  }
})

type PushPayload = { title: string; body: string; url?: string; tag?: string }

self.addEventListener('push', event => {
  let payload: PushPayload = { title: 'Finance', body: '' }
  try { payload = { ...payload, ...(event.data?.json() as PushPayload) } } catch { payload.body = event.data?.text() ?? '' }
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    tag: payload.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-32.png',
    data: { url: payload.url ?? '/' },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = new URL((event.notification.data as { url?: string } | null)?.url ?? '/', self.location.origin)
  if (target.origin !== self.location.origin) return
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin) as WindowClient | undefined
    if (existing) {
      await existing.focus()
      await existing.navigate(target.href).catch(() => undefined)
      return
    }
    await self.clients.openWindow(target.href)
  })())
})
