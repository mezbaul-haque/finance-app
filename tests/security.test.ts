import test from 'node:test'
import assert from 'node:assert/strict'
import { all, get } from '../server/db.ts'
import { createSession, createUser } from '../server/auth.ts'
import { resetLink } from '../server/people.ts'
import { client, ORIGIN, PASSWORD, setup, signIn } from './helpers.ts'

// Sign-in limits, cookies and what a password change cuts off.

const origin = { origin: ORIGIN }
const keys = { p256dh: 'key', auth: 'auth' }
const count = (db: Awaited<ReturnType<typeof setup>>['db'], sql: string, ...params: string[]) => get<{ count: number }>(db, `SELECT COUNT(*) AS count FROM ${sql}`, ...params)!.count

test('password guesses sent at the same time count towards the limit', async () => {
  const { app } = await setup()
  const guess = (password: string) => app.inject({ method: 'POST', url: '/api/auth/login', headers: origin, payload: { email: 'owner@example.test', password } })
  const responses = await Promise.all([...Array.from({ length: 19 }, (_, index) => `wrong guess ${index}`), PASSWORD].map(guess))
  assert.equal(responses.filter(response => response.statusCode === 401).length, 5)
  assert.equal(responses.filter(response => response.statusCode === 429).length, 15)
})

test('guesses of the current password sent at the same time count too', async () => {
  const { app } = await setup()
  const owner = client(app, (await signIn(app)).cookie)
  const statuses = (await Promise.all(Array.from({ length: 12 }, (_, index) => owner('POST', '/api/account/password', { currentPassword: `wrong ${index}`, newPassword: 'a new password' })))).map(result => result.status)
  assert.equal(statuses.filter(status => status === 403).length, 5)
  assert.equal(statuses.filter(status => status === 429).length, 7)
})

test('signing in correctly many times never reaches the limit', async () => {
  const { app } = await setup()
  for (let index = 0; index < 25; index++) assert.equal((await signIn(app)).response.statusCode, 200)
})

test('an encoded address gets the same sign-in and origin checks', async () => {
  const { app } = await setup()
  const { cookie } = await signIn(app)
  for (const url of ['/%61pi/bootstrap', '/ap%69/transactions', '/%61pi/%62ootstrap']) {
    const response = await app.inject({ method: 'GET', url })
    assert.equal(response.statusCode, 401, url)
    assert.equal(response.headers['cache-control'], 'no-store', url)
  }
  assert.equal((await app.inject({ method: 'GET', url: '/%61pi/bootstrap', headers: { cookie } })).statusCode, 200)
  assert.equal((await app.inject({ method: 'POST', url: '/%61pi/auth/logout', headers: { cookie } })).statusCode, 403)
  assert.equal((await app.inject({ method: 'GET', url: '/api/session', headers: { cookie } })).statusCode, 200, 'still signed in')
})

test('over HTTPS the cookie is bound to this host and browsers are told to stay on HTTPS', async () => {
  const { app, db, ownerId } = await setup({ config: { cookieSecure: true } })
  const { response, cookie } = await signIn(app)
  assert.match(String(response.headers['set-cookie']), /^__Host-finance_session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/)
  assert.equal(response.headers['strict-transport-security'], 'max-age=31536000')
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).statusCode, 200)
  // A cookie another site on the domain could set isn't accepted.
  const planted = `finance_session=${createSession(db, ownerId, undefined)}`
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie: planted } })).statusCode, 401)
})

test('signing in again ends the session the browser had', async () => {
  const { app, db, ownerId } = await setup()
  const { cookie } = await signIn(app)
  await app.inject({ method: 'POST', url: '/api/auth/login', headers: { ...origin, cookie }, payload: { email: 'owner@example.test', password: PASSWORD } })
  assert.equal((await app.inject({ url: '/api/session', headers: { cookie } })).statusCode, 401)
  assert.equal(count(db, 'sessions WHERE user_id = ?', ownerId), 1)
})

test('a password change stops older reset links and other devices’ notifications', async () => {
  const { app, db, ownerId } = await setup({ config: { membersEnabled: true } })
  const owner = client(app, (await signIn(app)).cookie)
  for (const device of ['this', 'lost']) await owner('POST', '/api/push/subscriptions', { endpoint: `https://push.example/${device}`, keys })
  const token = resetLink(db, ORIGIN, ownerId, 'cli').url.split('#')[1]
  assert.equal((await owner('POST', '/api/account/password', { currentPassword: PASSWORD, newPassword: 'a new password', endpoint: 'https://push.example/this' })).status, 200)
  assert.deepEqual(all<{ endpoint: string }>(db, 'SELECT endpoint FROM push_subscriptions').map(row => row.endpoint), ['https://push.example/this'])
  const accept = await app.inject({ method: 'POST', url: '/api/links/accept', headers: origin, payload: { token, password: 'someone else 123' } })
  assert.equal(accept.statusCode, 404)
})

test('a password reset stops notifications on every device', async () => {
  const { app, db, ownerId } = await setup({ config: { membersEnabled: true } })
  const owner = client(app, (await signIn(app)).cookie)
  await owner('POST', '/api/push/subscriptions', { endpoint: 'https://push.example/lost', keys })
  const token = resetLink(db, ORIGIN, ownerId, 'cli').url.split('#')[1]
  assert.equal((await app.inject({ method: 'POST', url: '/api/links/accept', headers: origin, payload: { token, password: 'a new password' } })).statusCode, 200)
  assert.equal(count(db, 'push_subscriptions'), 0)
})

test('the next person on a shared device stops the previous person’s notifications there', async () => {
  const { app, db, ownerId } = await setup()
  await createUser(db, { email: 'other@example.test', password: PASSWORD, role: 'member' })
  const first = client(app, (await signIn(app)).cookie)
  const second = client(app, (await signIn(app, 'other@example.test')).cookie)
  for (const device of ['shared', 'own']) await first('POST', '/api/push/subscriptions', { endpoint: `https://push.example/${device}`, keys })
  assert.deepEqual((await first('POST', '/api/push/device', { endpoint: 'https://push.example/shared' })).body, { subscribed: true })
  assert.deepEqual((await second('POST', '/api/push/device', { endpoint: 'https://push.example/shared' })).body, { subscribed: false })
  assert.equal(count(db, 'push_subscriptions WHERE user_id = ?', ownerId), 1)
  assert.deepEqual((await first('POST', '/api/push/device', { endpoint: 'https://push.example/shared' })).body, { subscribed: false })
})
