import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import type { Config } from '../server/config.ts'
import { openDatabase } from '../server/db.ts'
import { createUser, resetThrottleForTests } from '../server/auth.ts'
import type { PushSender } from '../server/push.ts'

export const ORIGIN = 'http://127.0.0.1:8787'
export const PASSWORD = 'correct horse battery'

export function fakePush(): PushSender & { sent: string[] } {
  const sent: string[] = []
  return { configured: true, publicKey: 'test-key', sent, accepts: () => true, async send(_target, message) { sent.push(message.tag); return 'sent' } }
}

/** A test app on an in-memory database. `config` overrides settings such as `membersEnabled`. */
export async function setup(options: { config?: Partial<Config>; fetch?: typeof fetch } = {}) {
  resetThrottleForTests()
  const db = openDatabase(':memory:')
  const push = fakePush()
  const config: Config = { ...loadConfig({ NODE_ENV: 'test' }), dbPath: ':memory:', staticDir: null, allowedOrigins: [ORIGIN], ...options.config }
  const app = buildApp({ db, config, push, fetch: options.fetch })
  const ownerId = await createUser(db, { email: 'owner@example.test', password: PASSWORD, displayName: 'Owner' })
  return { db, app, push, ownerId, config }
}

export async function signIn(app: Awaited<ReturnType<typeof setup>>['app'], email = 'owner@example.test', password = PASSWORD) {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: ORIGIN }, payload: { email, password } })
  const cookie = String(response.headers['set-cookie'] ?? '').split(';')[0]
  return { response, cookie }
}

export function client(app: Awaited<ReturnType<typeof setup>>['app'], cookie: string) {
  return async <T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
    const response = await app.inject({ method, url, headers: { cookie, origin: ORIGIN }, ...(payload === undefined ? {} : { payload: payload as object }) })
    return { status: response.statusCode, body: response.json() as T }
  }
}
