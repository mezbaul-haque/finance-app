import { buildApp } from '../server/app.ts'
import { loadConfig } from '../server/config.ts'
import { openDatabase } from '../server/db.ts'
import { createUser, resetThrottleForTests } from '../server/auth.ts'

export const ORIGIN = 'http://127.0.0.1:8787'
export const PASSWORD = 'correct horse battery'

export async function setup() {
  resetThrottleForTests()
  const db = openDatabase(':memory:')
  const config = { ...loadConfig({ NODE_ENV: 'test' }), dbPath: ':memory:', staticDir: null, allowedOrigins: [ORIGIN] }
  const app = buildApp({ db, config })
  const ownerId = await createUser(db, { email: 'owner@example.test', password: PASSWORD, displayName: 'Owner' })
  return { db, app, ownerId }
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
