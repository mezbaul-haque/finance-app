import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { backup } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { get, openDatabase, run } from '../server/db.ts'
import { createUser } from '../server/auth.ts'
import { checkDatabaseFile, createBackup, ownershipProblems, snapshotsToKeep } from '../server/backup.ts'
import { runJobs } from '../server/jobs.ts'
import { invite, removeMember } from '../server/people.ts'
import { ORIGIN, PASSWORD, setup } from './helpers.ts'

const tempDir = (context: { after: (fn: () => void) => void }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-db-'))
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a save during a backup doesn’t fail it: the backup is taken again', async context => {
  const { db, ownerId } = await setup()
  const dir = tempDir(context)
  let copies = 0
  const copyThenSave: typeof backup = async (...args) => {
    const pages = await backup(...args)
    if (++copies === 1) run(db, "INSERT INTO accounts (id, user_id, name) VALUES (?, ?, 'Bank')", randomUUID(), ownerId)
    return pages
  }
  const { counts, problems } = await createBackup(db, dir, 30, copyThenSave)
  assert.equal(copies, 2)
  assert.equal(counts.accounts, 2)
  assert.deepEqual(problems, [])
  assert.equal(fs.readdirSync(dir).length, 1, 'the snapshot that didn’t match is removed')
})

test('many backups on one day don’t push out earlier days', () => {
  const day = (number: number) => `2026-12-${String(number).padStart(2, '0')}`
  const nightly = Array.from({ length: 20 }, (_, index) => `finance-${day(index + 1)}T21-45-00-000Z.sqlite`)
  const updates = Array.from({ length: 40 }, (_, index) => `finance-${day(21)}T10-${String(index).padStart(2, '0')}-00-000Z.sqlite`)
  const kept = snapshotsToKeep([...updates, ...nightly, 'notes.txt'], 30)
  for (const name of nightly) assert.ok(kept.has(name), name)
  assert.equal(kept.size, 50)
  assert.ok(kept.has(updates[39]) && !kept.has(updates[0]))
  const old = Array.from({ length: 28 }, (_, index) => [`finance-2026-10-${String(index + 1).padStart(2, '0')}T21-45-00-000Z.sqlite`, `finance-2026-11-${String(index + 1).padStart(2, '0')}T21-45-00-000Z.sqlite`]).flat()
  assert.equal(snapshotsToKeep(old, 30).size, 30, 'days beyond the limit are pruned')
})

test('the check finds a record that points at another person’s account', async context => {
  const { db, ownerId } = await setup()
  const otherId = await createUser(db, { email: 'other@example.test', password: PASSWORD, role: 'member' })
  assert.deepEqual(ownershipProblems(db), [])
  const account = (userId: string) => get<{ id: string }>(db, 'SELECT id FROM accounts WHERE user_id = ?', userId)!.id
  run(db, "INSERT INTO transactions (id, user_id, account_id, kind, amount_poisha, occurred_on) VALUES (?, ?, ?, 'expense', 100, '2026-12-01')", randomUUID(), ownerId, account(otherId))
  assert.deepEqual(ownershipProblems(db), ['1 row(s) in transactions whose account_id belongs to another person'])
  // The backup is still written, and reports it.
  const { file, problems } = await createBackup(db, tempDir(context))
  assert.equal(problems.length, 1)
  assert.equal(checkDatabaseFile(file).problems.length, 1)
})

test('several processes can open a new database at once', async context => {
  const file = path.join(tempDir(context), 'new.sqlite')
  const script = `import { openDatabase } from ${JSON.stringify(path.resolve(import.meta.dirname, '../server/db.ts'))}; openDatabase(${JSON.stringify(file)}).close()`
  await Promise.all(Array.from({ length: 6 }, () => promisify(execFile)(process.execPath, ['--no-warnings', '--input-type=module', '-e', script])))
  const db = openDatabase(file)
  assert.equal(get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM schema_migrations')!.count, fs.readdirSync(path.resolve(import.meta.dirname, '../server/migrations')).length)
  assert.equal(get<{ synchronous: number }>(db, 'PRAGMA synchronous')!.synchronous, 2)
  db.close()
})

test('removing a member forgets their invitation, and old links are pruned', async () => {
  const { db, push } = await setup({ config: { membersEnabled: true } })
  const links = () => get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM user_links')!.count
  invite(db, ORIGIN, { email: 'Mina@example.test', displayName: 'Mina' }, 'cli')
  const memberId = await createUser(db, { email: 'mina@example.test', password: PASSWORD, role: 'member' })
  removeMember(db, memberId, 'owner')
  assert.equal(links(), 0)

  invite(db, ORIGIN, { email: 'later@example.test' }, 'cli')
  await runJobs(db, push, new Date(Date.now() + 36 * 86_400_000))
  assert.equal(links(), 1, 'kept for a month after it expires')
  await runJobs(db, push, new Date(Date.now() + 38 * 86_400_000))
  assert.equal(links(), 0)
})
