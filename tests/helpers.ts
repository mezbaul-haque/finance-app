import { createHash, randomBytes } from 'node:crypto'
import { buildAdminApp } from '../server/admin.ts'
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

/**
 * A "porichoy" copy with members and its private admin listener, and a "mezbaul" copy
 * whose owner manages porichoy through it. `fetch` is wired to the listener in memory.
 */
export async function twoCopies(options: { mezbaulToken?: string; unreachable?: boolean } = {}) {
  const token = randomBytes(32).toString('base64url')
  const porichoy = await setup({ config: { membersEnabled: true, admin: { port: 18792, tokenSha256: createHash('sha256').update(token).digest('hex') } } })
  const adminApp = buildAdminApp({ db: porichoy.db, config: porichoy.config })
  const fetchToAdmin = (async (input: string | URL | Request, init?: RequestInit) => {
    if (options.unreachable) throw new TypeError('fetch failed')
    const url = new URL(String(input))
    const response = await adminApp.inject({
      method: (init?.method ?? 'GET') as 'GET', url: url.pathname + url.search, headers: init?.headers as Record<string, string>,
      ...(init?.body ? { payload: String(init.body) } : {}),
    })
    return new Response(response.body, { status: response.statusCode, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const mezbaul = await setup({ config: { remoteAdmin: { url: 'http://127.0.0.1:18792', token: options.mezbaulToken ?? token } }, fetch: fetchToAdmin })
  return {
    token, porichoy, mezbaul, adminApp,
    porichoyOwner: client(porichoy.app, (await signIn(porichoy.app)).cookie),
    mezbaulOwner: client(mezbaul.app, (await signIn(mezbaul.app)).cookie),
  }
}
