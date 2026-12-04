import { createHash } from 'node:crypto'
import * as webpush from 'web-push'
import type { Config } from './config.ts'

export type PushTarget = { endpoint: string; p256dh: string; auth: string }
export type PushMessage = { title: string; body: string; url: string; tag: string }
export type PushOutcome = 'sent' | 'gone' | 'retry'

export type PushSender = {
  configured: boolean
  publicKey: string | null
  send(target: PushTarget, message: PushMessage, dedupeKey: string): Promise<PushOutcome>
}

/** Web Push via VAPID. A `topic` lets the push service replace an undelivered copy of the same event. */
export function createPushSender(config: Config): PushSender {
  if (!config.vapid) {
    return { configured: false, publicKey: null, send: async () => 'retry' }
  }
  webpush.setVapidDetails(config.vapid.subject, config.vapid.publicKey, config.vapid.privateKey)
  return {
    configured: true,
    publicKey: config.vapid.publicKey,
    async send(target, message, dedupeKey) {
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
          JSON.stringify(message),
          { TTL: 12 * 3600, urgency: 'normal', topic: createHash('sha256').update(dedupeKey).digest('base64url').slice(0, 32) },
        )
        return 'sent'
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode
        return status === 404 || status === 410 ? 'gone' : 'retry'
      }
    },
  }
}
