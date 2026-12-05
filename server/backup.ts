import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type { DB } from './db.ts'

const TABLES = ['users', 'accounts', 'categories', 'transactions', 'budgets', 'recurring_rules', 'purchase_decisions', 'transfers', 'goals']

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

/**
 * Writes a consistent snapshot using SQLite's online backup API (safe while the
 * app is running), verifies it, and keeps the newest `keep` snapshots.
 */
export async function createBackup(db: DB, directory: string, keep = 30): Promise<{ file: string; counts: Record<string, number> }> {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(directory, `finance-${stamp}.sqlite`)
  await sqliteBackup(db, file)
  fs.chmodSync(file, 0o600)
  // Make the snapshot one self-contained file: no -wal or -shm files beside it.
  const snapshot = new DatabaseSync(file)
  snapshot.exec('PRAGMA journal_mode = DELETE')
  snapshot.close()
  const counts = verifyDatabaseFile(file)
  const expected = tableCounts(db)
  for (const table of TABLES) {
    if (counts[table] !== expected[table]) throw new Error(`Backup row count for ${table} is ${counts[table]}, expected ${expected[table]}.`)
  }
  const snapshots = fs.readdirSync(directory).filter(name => /^finance-.+\.sqlite$/.test(name)).sort()
  for (const old of snapshots.slice(0, Math.max(0, snapshots.length - keep))) {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(path.join(directory, old + suffix), { force: true })
  }
  return { file, counts }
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
