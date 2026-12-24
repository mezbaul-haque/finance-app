import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

export type DB = DatabaseSync
type Param = null | number | bigint | string | NodeJS.ArrayBufferView
export type Row = Record<string, Param>

const migrationsDir = path.join(import.meta.dirname, 'migrations')

export function openDatabase(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  // FULL: once the app says "saved", a power cut can't undo it. NORMAL could lose the last saves.
  db.exec('PRAGMA synchronous = FULL')
  migrate(db)
  return db
}

/** Applies each numbered .sql file once, inside a transaction. Applied files are never re-run. */
export function migrate(db: DB): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`)
  const isApplied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?')
  const files = fs.readdirSync(migrationsDir).filter(file => /^\d{4}_.+\.sql$/.test(file)).sort()
  const newlyApplied: string[] = []
  for (const file of files) {
    if (isApplied.get(file)) continue
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
    transaction(db, () => {
      // Checked again under the write lock: the reminders job may have applied it meanwhile.
      if (isApplied.get(file)) return
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(file)
      newlyApplied.push(file)
    })
  }
  return newlyApplied
}

const depth = new WeakMap<DB, number>()

/**
 * Runs fn inside BEGIN IMMEDIATE … COMMIT, rolling back on any error.
 * Nested calls use savepoints, so helpers can be composed safely.
 */
export function transaction<T>(db: DB, fn: () => T): T {
  const level = depth.get(db) ?? 0
  const savepoint = `sp_${level}`
  db.exec(level === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`)
  depth.set(db, level + 1)
  try {
    const result = fn()
    db.exec(level === 0 ? 'COMMIT' : `RELEASE ${savepoint}`)
    return result
  } catch (error) {
    db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`)
    throw error
  } finally {
    depth.set(db, level)
  }
}

export function get<T>(db: DB, sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined
}

export function all<T>(db: DB, sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[]
}

export function run(db: DB, sql: string, ...params: Param[]) {
  return db.prepare(sql).run(...params)
}

export const nowIso = () => new Date().toISOString()
