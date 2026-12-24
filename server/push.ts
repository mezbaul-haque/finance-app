import { createHash } from 'node:crypto'
import * as webpush from 'web-push'
import type { Config } from './config.ts'

export type PushTarget = { endpoint: string; p256dh: string; auth: string }
export type PushMessage = { title: string; body: string; url: string; tag: string }
export type PushOutcome = 'sent' | 'gone' | 'retry'

export type PushSender = {
  configured: boolean
  publicKey: string | null
  /** Whether an address belongs to a push service this server will contact. */
  accepts(endpoint: string): boolean
  send(target: PushTarget, message: PushMessage, dedupeKey: string): Promise<PushOutcome>
}

const SEND_TIMEOUT_MS = 10_000
// Google (Chrome and most Android browsers), Mozilla, Apple and Microsoft.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)+(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))$/

/**
 * Browsers get their push address from their maker's push service. The server sends requests
 * to whatever address is stored, so any other host is refused: otherwise a member could
 * point it at a machine on the server's own network.
 */
export function isPushServiceUrl(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false
  const url = new URL(endpoint)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.test(url.hostname)
}

/** Web Push via VAPID. A `topic` lets the push service replace an undelivered copy of the same event. */
export function createPushSender(config: Config): PushSender {
  if (!config.vapid) {
    return { configured: false, publicKey: null, accepts: isPushServiceUrl, send: async () => 'retry' }
  }
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey)
  return {
    configured: true,
    publicKey: config.vapid.publicKey,
    accepts: isPushServiceUrl,
    async send(target, message, dedupeKey) {
      // Stored before addresses were checked: drop it.
      if (!isPushServiceUrl(target.endpoint)) return 'gone'
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(message),
          { TTL: 12 * 3600, urgency: 'normal', topic: createHash('sha256').update(dedupeKey).digest('base64url').slice(0, 32), timeout: SEND_TIMEOUT_MS },
        )
        return 'sent'
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        return status === 404 || status === 410 ? 'gone' : 'retry'
      }
    },
  }
}
