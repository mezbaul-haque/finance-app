// Starts one of the two extra copies the members browser tests use, each on a fresh
// throwaway database: `porichoy` has members and a private admin listener, and
// `manager` manages porichoy's members from its owner account through that listener.
// Usage: node scripts/e2e-members-server.ts porichoy|manager
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const E2E_COPIES = {
  porichoy: { port: 18789, adminPort: 18798, email: 'owner@porichoy.test' },
  manager: { port: 18790, email: 'owner@manager.test' },
} as const
// A fixed key is fine here: these copies only ever hold synthetic test data.
const ADMIN_TOKEN = 'e2e-admin-key-for-throwaway-test-copies-only'

const role = process.argv[2] as keyof typeof E2E_COPIES
if (!Object.hasOwn(E2E_COPIES, role)) throw new Error('Pass porichoy or manager.')
const copy = E2E_COPIES[role]

const dir = path.resolve(import.meta.dirname, '..', '.data', `e2e-${role}`)
fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(dir, { recursive: true })
process.env.FINANCE_DB_PATH = path.join(dir, 'finance.sqlite')
process.env.PORT = String(copy.port)
process.env.APP_ORIGIN = `http://127.0.0.1:${copy.port}`
process.env.COOKIE_SECURE = 'false'
if (role === 'porichoy') {
  process.env.FINANCE_MEMBERS = 'on'
  process.env.FINANCE_ADMIN_PORT = String(E2E_COPIES.porichoy.adminPort)
  process.env.FINANCE_ADMIN_TOKEN_SHA256 = createHash('sha256').update(ADMIN_TOKEN).digest('hex')
} else {
  process.env.FINANCE_REMOTE_ADMIN_URL = `http://127.0.0.1:${E2E_COPIES.porichoy.adminPort}`
  process.env.FINANCE_REMOTE_ADMIN_TOKEN = ADMIN_TOKEN
}

const { openDatabase } = await import('../server/db.ts')
const { createUser } = await import('../server/auth.ts')
const db = openDatabase(process.env.FINANCE_DB_PATH)
await createUser(db, { email: copy.email, password: 'e2e-password-123', displayName: 'Owner' })
db.close()
await import('../server/main.ts')
