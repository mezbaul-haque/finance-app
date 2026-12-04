// Starts the built app against a fresh synthetic database for browser tests.
import fs from 'node:fs'
import path from 'node:path'

const dir = path.resolve(import.meta.dirname, '..', '.data', 'e2e')
fs.rmSync(dir, { recursive: true, force: true })
fs.mkdirSync(dir, { recursive: true })
process.env.FINANCE_DB_PATH = path.join(dir, 'finance-e2e.sqlite')
process.env.PORT = '8788'
process.env.APP_ORIGIN = 'http://127.0.0.1:8788'
process.env.COOKIE_SECURE = 'false'

const { openDatabase } = await import('../server/db.ts')
const { createUser } = await import('../server/auth.ts')
const db = openDatabase(process.env.FINANCE_DB_PATH)
await createUser(db, { email: 'e2e@example.test', password: 'e2e-password-123', displayName: 'Test' })
db.close()
await import('../server/main.ts')
