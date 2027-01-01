import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type { DB } from './db.ts'

const TABLES = ['users', 'accounts', 'categories', 'transactions', 'budgets', 'recurring_rules', 'purchase_decisions', 'transfers', 'goals', 'chat_messages', 'chat_reactions', 'chat_reads']

export function tableCounts(db: DB): Record<string, number> {
  // A backup taken before a migration lacks the newer tables; count only what exists.
  const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => String(row.name)))
  return Object.fromEntries(TABLES.filter(table => present.has(table)).map(table => [table, Number((db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as { count: number }).count)]))
}

/** Checks a database file opens, passes integrity_check, and returns its row counts. */
export function verifyDatabaseFile(file: string): Record<string, number> {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const result = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
    if (result.integrity_check !== 'ok') throw new Error(`Integrity check failed for ${file}: ${result.integrity_check}`)
    return tableCounts(db)
  } finally {
    db.close()
  }
}

// Every column that points at another record, which must belong to the same person.
const OWNED_REFERENCES = [
  ['transactions', 'account_id', 'accounts'], ['transactions', 'category_id', 'categories'], ['transactions', 'recurring_rule_id', 'recurring_rules'],
  ['budgets', 'category_id', 'categories'], ['recurring_rules', 'account_id', 'accounts'], ['recurring_rules', 'category_id', 'categories'],
  ['transfers', 'from_account_id', 'accounts'], ['transfers', 'to_account_id', 'accounts'], ['goals', 'account_id', 'accounts'],
  ['user_settings', 'last_account_id', 'accounts'],
] as const

/**
 * Looks for broken references, records that point at another person's account, category
 * or rule, and people without settings. Returns counts only, never anyone's data.
 */
export function ownershipProblems(db: DB): string[] {
  const present = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => String(row.name)))
  const count = (sql: string) => Number((db.prepare(sql).get() as { count: number }).count)
  const problems: string[] = []
  const broken = db.prepare('PRAGMA foreign_key_check').all().length
  if (broken) problems.push(`${broken} broken reference(s)`)
  for (const [table, column, target] of OWNED_REFERENCES) {
    if (!present.has(table) || !present.has(target)) continue
    const found = count(`SELECT COUNT(*) AS count FROM ${table} r JOIN ${target} t ON t.id = r.${column} WHERE t.user_id <> r.user_id`)
    if (found) problems.push(`${found} row(s) in ${table} whose ${column} belongs to another person`)
  }
  const withoutSettings = count('SELECT COUNT(*) AS count FROM users WHERE id NOT IN (SELECT user_id FROM user_settings)')
  if (withoutSettings) problems.push(`${withoutSettings} person/people without settings`)
  return problems
}

/** Integrity, row counts and ownership of a database file, without changing it. */
export function checkDatabaseFile(file: string): { counts: Record<string, number>; problems: string[] } {
  const counts = verifyDatabaseFile(file)
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return { counts, problems: ownershipProblems(db) }
  } finally {
    db.close()
  }
}

const SNAPSHOT = /^finance-(\d{4}-\d{2}-\d{2})T.+\.sqlite$/

/**
 * Which snapshots to keep: the newest `keep`, plus the last one of each of the newest
 * `keep` days, so a day with many updates doesn't push out older days.
 */
export function snapshotsToKeep(names: string[], keep: number): Set<string> {
  const newestFirst = names.filter(name => SNAPSHOT.test(name)).sort().reverse()
  const lastOfDay = new Map<string, string>()
  for (const name of newestFirst) {
    const day = SNAPSHOT.exec(name)![1]
    if (!lastOfDay.has(day)) lastOfDay.set(day, name)
  }
  return new Set([...newestFirst.slice(0, keep), ...[...lastOfDay.values()].slice(0, keep)])
}

const removeSnapshot = (file: string) => { for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true }) }

/** One snapshot, checked. Null when its row counts differ from the live database's. */
async function writeSnapshot(db: DB, directory: string, copy: typeof sqliteBackup): Promise<{ file: string; counts: Record<string, number>; problems: string[] } | null> {
  const file = path.join(directory, `finance-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`)
  try {
    await copy(db, file)
    fs.chmodSync(file, 0o600)
    // Make the snapshot one self-contained file: no -wal or -shm files beside it.
    const snapshot = new DatabaseSync(file)
    snapshot.exec('PRAGMA journal_mode = DELETE')
    snapshot.close()
    const { counts, problems } = checkDatabaseFile(file)
    const expected = tableCounts(db)
    if (TABLES.every(table => counts[table] === expected[table])) return { file, counts, problems }
  } catch (error) {
    removeSnapshot(file)
    throw error
  }
  removeSnapshot(file)
  return null
}

const BACKUP_ATTEMPTS = 5

/**
 * Writes a consistent snapshot using SQLite's online backup API (safe while the
 * app is running), verifies it, and prunes old ones (see `snapshotsToKeep`). If someone
 * saves during the backup the counts differ, so it's taken again. `problems` lists what
 * the ownership check found; the snapshot is kept either way.
 */
export async function createBackup(db: DB, directory: string, keep = 30, copy = sqliteBackup): Promise<{ file: string; counts: Record<string, number>; problems: string[] }> {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  for (let attempt = 1; attempt <= BACKUP_ATTEMPTS; attempt++) {
    const result = await writeSnapshot(db, directory, copy)
    if (!result) continue
    const names = fs.readdirSync(directory).filter(name => SNAPSHOT.test(name))
    const kept = snapshotsToKeep(names, keep)
    for (const name of names) if (!kept.has(name)) removeSnapshot(path.join(directory, name))
    return result
  }
  throw new Error(`The backup's row counts didn't match the database after ${BACKUP_ATTEMPTS} attempts.`)
}

/**
 * Replaces the database file with a verified backup. Stop the service first.
 * The current file is kept alongside as `<db>.pre-restore-<time>`.
 */
export function restoreBackup(backupFile: string, dbPath: string): { counts: Record<string, number>; previous: string | null } {
  const counts = verifyDatabaseFile(backupFile)
  let previous: string | null = null
  if (fs.existsSync(dbPath)) {
    // Fold any WAL contents into the main file before moving it aside.
    const current = new DatabaseSync(dbPath)
    current.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    current.close()
    previous = `${dbPath}.pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`
    fs.renameSync(dbPath, previous)
  }
  for (const suffix of ['-wal', '-shm']) fs.rmSync(`${dbPath}${suffix}`, { force: true })
  const temporary = `${dbPath}.restoring`
  fs.copyFileSync(backupFile, temporary)
  fs.chmodSync(temporary, 0o600)
  fs.renameSync(temporary, dbPath)
  verifyDatabaseFile(dbPath)
  return { counts, previous }
}
