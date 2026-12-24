import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { DB } from '../server/db.ts'
import { get, run } from '../server/db.ts'
import { createUser } from '../server/auth.ts'
import { deliverPending, runJobs } from '../server/jobs.ts'
import { createPushSender, isPushServiceUrl } from '../server/push.ts'
import { client, fakePush, PASSWORD, setup, signIn } from './helpers.ts'

// One person's data, device or request must not affect other people's reminders.

function addDevice(db: DB, userId: string, endpoint: string) {
  run(db, "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, 'key', 'auth')", randomUUID(), userId, endpoint)
}
function addNotification(db: DB, userId: string, key: string) {
  run(db, "INSERT INTO notifications (id, user_id, dedupe_key, kind, title, body, deliver_after, expires_at) VALUES (?, ?, ?, 'bill', 'Rent', 'Due', '2020-01-01T00:00:00Z', '2999-01-01T00:00:00Z')", randomUUID(), userId, key)
}
const statusOf = (db: DB, key: string) => get<{ status: string }>(db, 'SELECT status FROM notifications WHERE dedupe_key = ?', key)!.status

async function twoPeople() {
  const context = await setup()
  const otherId = await createUser(context.db, { email: 'other@example.test', password: PASSWORD, role: 'member' })
  addDevice(context.db, context.ownerId, 'https://push.example/owner')
  addDevice(context.db, otherId, 'https://push.example/other')
  return { ...context, otherId }
}

test('a problem in one person’s records doesn’t stop anyone else’s reminders', async context => {
  context.mock.method(console, 'error', () => undefined)
  const { db, push, ownerId, otherId } = await twoPeople()
  addNotification(db, ownerId, 'owner-bill')
  addNotification(db, otherId, 'other-bill')
  // Settings missing: every step for the first person throws.
  run(db, 'DELETE FROM user_settings WHERE user_id = ?', ownerId)
  const report = await runJobs(db, push)
  assert.equal(report.errors, 2, 'scheduling and delivery for that person')
  assert.equal(statusOf(db, 'other-bill'), 'sent')
  assert.equal(statusOf(db, 'owner-bill'), 'pending')
})

test('a push error for one notification doesn’t stop the next', async context => {
  context.mock.method(console, 'error', () => undefined)
  const { db, ownerId, otherId } = await twoPeople()
  addNotification(db, ownerId, 'owner-bill')
  addNotification(db, otherId, 'other-bill')
  const push = { ...fakePush(), async send(target: { endpoint: string }) { if (target.endpoint.endsWith('owner')) throw new Error('broken'); return 'sent' as const } }
  const report = await deliverPending(db, push)
  assert.equal(report.errors, 1)
  assert.equal(statusOf(db, 'other-bill'), 'sent')
})

test('sending a test touches only your own notifications', async () => {
  const { app, db, ownerId } = await twoPeople()
  addNotification(db, ownerId, 'owner-bill')
  const other = client(app, (await signIn(app, 'other@example.test')).cookie)
  const { body } = await other<{ sent: number }>('POST', '/api/push/test', {})
  assert.equal(body.sent, 1)
  assert.equal(statusOf(db, 'owner-bill'), 'pending')
})

test('only browser makers’ push services are accepted', async () => {
  for (const url of [
    'https://fcm.googleapis.com/fcm/send/abc:def', 'https://fcm.googleapis.com/wp/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc', 'https://wns2-sg2p.notify.windows.com/w/?token=abc',
  ]) assert.equal(isPushServiceUrl(url), true, url)
  for (const url of [
    'https://192.168.0.1/admin', 'https://localhost/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x',
    'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x', 'https://evil.example/fcm.googleapis.com', 'not a url',
  ]) assert.equal(isPushServiceUrl(url), false, url)

  const { app, push } = await setup()
  push.accepts = isPushServiceUrl
  const owner = client(app, (await signIn(app)).cookie)
  const keys = { p256dh: 'key', auth: 'auth' }
  assert.equal((await owner('POST', '/api/push/subscriptions', { endpoint: 'https://192.168.0.1/admin', keys })).status, 400)
  assert.equal((await owner('POST', '/api/push/subscriptions', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status, 200)
})

test('an unsupported address stored earlier is never contacted', async () => {
  const { config } = await setup()
  // Real, freshly generated test keys: web-push checks their shape.
  const webpush = await import('web-push')
  const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:test@example.test' }
  const sender = createPushSender({ ...config, vapid })
  assert.equal(await sender.send({ endpoint: 'https://192.168.0.1/admin', p256dh: 'key', auth: 'auth' }, { title: '', body: '', url: '/', tag: 't' }, 't'), 'gone')
})
