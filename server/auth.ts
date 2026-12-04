import { DEFAULT_CATEGORIES } from '../src/lib/default-categories.ts'
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { DB } from './db.ts'
import { get, run, transaction } from './db.ts'

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>

export const SESSION_COOKIE = 'finance_session'
export const SESSION_IDLE_DAYS = 30
const SESSION_ABSOLUTE_DAYS = 180
export const MIN_PASSWORD_LENGTH = 10
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const hash = await scryptAsync(password.normalize('NFKC'), salt, 64, SCRYPT)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$')
  if (scheme !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = await scryptAsync(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  })
  return timingSafeEqual(actual, expected)
}

/** A fixed hash used to spend the same time when an email is unknown. */
let dummyHash: Promise<string> | null = null
export const getDummyHash = () => (dummyHash ??= hashPassword(randomUUID()))

/** Creates a user with default categories, a Cash account and settings. Used only by the local CLI and tests. */
export async function createUser(db: DB, input: { email: string; password: string; displayName?: string | null }): Promise<string> {
  const email = input.email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.')
  if (input.password.length < MIN_PASSWORD_LENGTH) throw new Error(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
  const passwordHash = await hashPassword(input.password)
  const userId = randomUUID()
  transaction(db, () => {
    run(db, 'INSERT INTO users (id, email, display_name, password_hash) VALUES (?, ?, ?, ?)', userId, email, input.displayName?.trim() || null, passwordHash)
    const cashId = randomUUID()
    run(db, "INSERT INTO accounts (id, user_id, name, kind) VALUES (?, ?, 'Cash', 'cash')", cashId, userId)
    run(db, 'INSERT INTO user_settings (user_id, last_account_id) VALUES (?, ?)', userId, cashId)
    for (const [name, kind, color] of DEFAULT_CATEGORIES) {
      run(db, 'INSERT INTO categories (id, user_id, name, kind, color) VALUES (?, ?, ?, ?, ?)', randomUUID(), userId, name, kind, color)
    }
  })
  return userId
}

export async function setPassword(db: DB, email: string, password: string): Promise<void> {
  if (password.length < MIN_PASSWORD_LENGTH) throw new Error(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
  const user = get<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', email.trim().toLowerCase())
  if (!user) throw new Error('No user has that email address.')
  const hash = await hashPassword(password)
  transaction(db, () => {
    run(db, "UPDATE users SET password_hash = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?", hash, user.id)
    // A password change signs out every existing session.
    run(db, 'DELETE FROM sessions WHERE user_id = ?', user.id)
  })
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

const addDaysIso = (days: number, from = Date.now()) => new Date(from + days * 86_400_000).toISOString()

export function createSession(db: DB, userId: string, userAgent: string | undefined): string {
  const token = randomBytes(32).toString('base64url')
  const now = new Date().toISOString()
  run(db, 'INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?)',
    hashToken(token), userId, now, now, addDaysIso(SESSION_IDLE_DAYS), userAgent?.slice(0, 200) ?? null)
  return token
}

export type SessionUser = { id: string; email: string; displayName: string | null }
export type SessionRead = { user: SessionUser; refreshed: boolean }

/** Returns the session's user, extending an idle session at most once an hour. */
export function readSession(db: DB, token: string | undefined): SessionRead | null {
  if (!token || token.length > 100) return null
  const tokenHash = hashToken(token)
  const row = get<{ user_id: string; created_at: string; last_seen_at: string; expires_at: string; email: string; display_name: string | null }>(db,
    `SELECT s.user_id, s.created_at, s.last_seen_at, s.expires_at, u.email, u.display_name
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`, tokenHash)
  if (!row) return null
  const now = Date.now()
  if (Date.parse(row.expires_at) <= now || Date.parse(row.created_at) + SESSION_ABSOLUTE_DAYS * 86_400_000 <= now) {
    run(db, 'DELETE FROM sessions WHERE token_hash = ?', tokenHash)
    return null
  }
  const refreshed = now - Date.parse(row.last_seen_at) > 3_600_000
  if (refreshed) {
    run(db, 'UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?', new Date(now).toISOString(), addDaysIso(SESSION_IDLE_DAYS, now), tokenHash)
  }
  return { user: { id: row.user_id, email: row.email, displayName: row.display_name }, refreshed }
}

export function deleteSession(db: DB, token: string | undefined) {
  if (token) run(db, 'DELETE FROM sessions WHERE token_hash = ?', hashToken(token))
}

export function pruneSessions(db: DB) {
  run(db, 'DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString())
}

// Login throttling: at most 5 failures per email and 20 per client address in 15 minutes.
const WINDOW_MS = 15 * 60_000
const failures = new Map<string, { count: number; resetAt: number }>()
const LIMITS = { email: 5, ip: 20 }

export function isThrottled(email: string, ip: string): boolean {
  const now = Date.now()
  return ([['email', email], ['ip', ip]] as const).some(([type, value]) => {
    const entry = failures.get(`${type}:${value}`)
    return !!entry && entry.resetAt > now && entry.count >= LIMITS[type]
  })
}

export function recordFailure(email: string, ip: string) {
  const now = Date.now()
  for (const key of [`email:${email}`, `ip:${ip}`]) {
    const entry = failures.get(key)
    if (!entry || entry.resetAt <= now) failures.set(key, { count: 1, resetAt: now + WINDOW_MS })
    else entry.count++
  }
}

export function clearFailures(email: string) {
  failures.delete(`email:${email}`)
}

export function resetThrottleForTests() {
  failures.clear()
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  for (const part of header?.split(';') ?? []) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const name = part.slice(0, index).trim()
    if (name && !(name in cookies)) {
      try { cookies[name] = decodeURIComponent(part.slice(index + 1).trim()) } catch { /* ignore malformed cookie */ }
    }
  }
  return cookies
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_IDLE_DAYS * 86400}${secure ? '; Secure' : ''}`
}

export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`
}
