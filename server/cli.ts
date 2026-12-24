// Local administration for Finance. Run with `npm run finance -- <command>`.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import readline from 'node:readline'
import { Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import * as webpush from 'web-push'
import { loadConfig } from './config.ts'
import { all, get, openDatabase, run, transaction } from './db.ts'
import { createUser, setPassword } from './auth.ts'
import { invite, resetLink } from './people.ts'
import { checkDatabaseFile, createBackup, restoreBackup, verifyDatabaseFile } from './backup.ts'
import { runJobs } from './jobs.ts'
import { createPushSender } from './push.ts'
import { addDays, addMonths, monthOf, todayIn } from '../src/lib/dates.ts'

const usage = `Usage: npm run finance -- <command> [options]

  create-owner --email <email> [--name <name>]   Create the single owner account (prompts for a password)
  set-password --email <email>                   Change a password and sign out every session
  backup [--dir <directory>]                     Write and verify a snapshot (default: FINANCE_BACKUP_DIR)
  verify <file>                                  Check a backup's integrity and print its row counts
  check [file]                                   Check integrity and that every record belongs to one person (default: the live database)
  restore <file>                                 Replace the database with a backup (stop the service first)
  jobs                                           Queue and deliver due reminders once
  vapid-keys                                     Generate Web Push keys for the environment file
  seed-demo --email <email>                      Add synthetic history for a test account (never production)
  invite --email <email> [--name <name>]         Print a one-time invitation link (needs FINANCE_MEMBERS=on)
  reset-link --email <email>                     Print a one-time password-reset link (needs FINANCE_MEMBERS=on)
  admin-token                                    Print a new key for managing this copy's members from another copy

Environment: FINANCE_DB_PATH, FINANCE_OWNER_PASSWORD (optional, skips the prompt), FINANCE_BACKUP_DIR`

function promptHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('No terminal for a password prompt. Set FINANCE_OWNER_PASSWORD instead.')
  let muted = false
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding); callback() } })
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true })
  return new Promise(resolve => {
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer) })
    muted = true
  })
}

async function readPassword(): Promise<string> {
  if (process.env.FINANCE_OWNER_PASSWORD) return process.env.FINANCE_OWNER_PASSWORD
  const first = await promptHidden('Password: ')
  const second = await promptHidden('Repeat password: ')
  if (first !== second) throw new Error('The passwords don’t match.')
  return first
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { email: { type: 'string' }, name: { type: 'string' }, dir: { type: 'string' } },
})
const [command, argument] = positionals
const config = loadConfig()

switch (command) {
  case 'create-owner': {
    if (!values.email) throw new Error('--email is required.')
    const db = openDatabase(config.dbPath)
    const existing = get<{ count: number }>(db, "SELECT COUNT(*) AS count FROM users WHERE role = 'owner'")!.count
    if (existing > 0) throw new Error('An owner account already exists. Each copy has one owner; use set-password to change it.')
    const id = await createUser(db, { email: values.email, password: await readPassword(), displayName: values.name })
    console.log(`Created owner ${values.email} (${id}) in ${config.dbPath}`)
    break
  }
  case 'set-password': {
    if (!values.email) throw new Error('--email is required.')
    const db = openDatabase(config.dbPath)
    await setPassword(db, values.email, await readPassword())
    console.log('Password changed. Every existing session was signed out.')
    break
  }
  case 'backup': {
    const directory = values.dir ?? process.env.FINANCE_BACKUP_DIR
    if (!directory) throw new Error('Pass --dir or set FINANCE_BACKUP_DIR.')
    const db = openDatabase(config.dbPath)
    const { file, counts, problems } = await createBackup(db, directory)
    console.log(`Backup written and verified: ${file}`)
    console.log(counts)
    // The backup itself is good, so this is a warning: failing here would also block updates.
    if (problems.length) console.error(`Warning: ${problems.join('; ')}. Run \`check\`.`)
    break
  }
  case 'check': {
    const { counts, problems } = checkDatabaseFile(argument ?? config.dbPath)
    console.log(counts)
    if (problems.length) {
      console.error(`Problems found:\n- ${problems.join('\n- ')}`)
      process.exitCode = 1
    } else console.log('Integrity ok, and every record belongs to one person.')
    break
  }
  case 'verify': {
    if (!argument) throw new Error('Pass the backup file to verify.')
    console.log('Integrity ok', verifyDatabaseFile(argument))
    break
  }
  case 'restore': {
    if (!argument) throw new Error('Pass the backup file to restore.')
    const { counts, previous } = restoreBackup(argument, config.dbPath)
    console.log(`Restored ${argument} to ${config.dbPath}`)
    if (previous) console.log(`The previous database was kept at ${previous}`)
    console.log(counts)
    break
  }
  case 'jobs': {
    const db = openDatabase(config.dbPath)
    const report = await runJobs(db, createPushSender(config))
    console.log(report)
    // Everyone else's reminders were still handled; failing makes the problem visible in systemctl.
    if (report.errors) process.exitCode = 1
    break
  }
  case 'vapid-keys': {
    const keys = webpush.generateVAPIDKeys()
    console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}\nVAPID_PRIVATE_KEY=${keys.privateKey}\nVAPID_SUBJECT=mailto:you@example.com`)
    break
  }
  case 'seed-demo': {
    if (config.production) throw new Error('seed-demo is for test databases only.')
    if (!values.email) throw new Error('--email is required.')
    const db = openDatabase(config.dbPath)
    const user = get<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', values.email.toLowerCase())
    if (!user) throw new Error('Create the account first with create-owner.')
    if (get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM transactions WHERE user_id = ?', user.id)!.count > 0) throw new Error('That account already has transactions.')
    seedDemo(db, user.id)
    console.log('Synthetic history added.')
    break
  }
  case 'invite':
  case 'reset-link': {
    if (!config.membersEnabled) throw new Error('Members are off for this copy. Set FINANCE_MEMBERS=on in its environment first.')
    if (!values.email) throw new Error('--email is required.')
    const db = openDatabase(config.dbPath)
    const origin = config.allowedOrigins[0]
    let created
    if (command === 'invite') {
      created = invite(db, origin, { email: values.email, displayName: values.name }, 'cli')
    } else {
      const user = get<{ id: string }>(db, 'SELECT id FROM users WHERE email = ?', values.email.trim().toLowerCase())
      if (!user) throw new Error('No one has an account with that email.')
      created = resetLink(db, origin, user.id, 'cli')
    }
    console.log(`Send this link to ${created.link.email} yourself. It works once and expires ${created.link.expiresAt}:`)
    console.log(created.url)
    break
  }
  case 'admin-token': {
    // The copy whose members are managed keeps only the hash; the managing copy keeps the token.
    const token = randomBytes(32).toString('base64url')
    console.log(`# In the env file of the copy WITH members (alongside FINANCE_MEMBERS=on and FINANCE_ADMIN_PORT):`)
    console.log(`FINANCE_ADMIN_TOKEN_SHA256=${createHash('sha256').update(token).digest('hex')}`)
    console.log(`# In the env file of the copy that MANAGES them (alongside FINANCE_REMOTE_ADMIN_URL):`)
    console.log(`FINANCE_REMOTE_ADMIN_TOKEN=${token}`)
    break
  }
  default:
    console.log(usage)
    process.exitCode = command ? 1 : 0
}

/** Five months of plausible synthetic activity, so insights and guidance have something to show. */
function seedDemo(db: ReturnType<typeof openDatabase>, userId: string) {
  const today = todayIn('Asia/Dhaka')
  const categories = new Map(all<{ id: string; name: string }>(db, 'SELECT id, name FROM categories WHERE user_id = ?', userId).map(row => [row.name, row.id]))
  const cash = get<{ id: string }>(db, "SELECT id FROM accounts WHERE user_id = ? AND name = 'Cash'", userId)!.id
  const bank = randomUUID()
  const bkash = randomUUID()
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const add = (date: string, kind: string, category: string, taka: number, account: string, merchant: string | null) => {
    if (date > today) return
    run(db, 'INSERT INTO transactions (id, user_id, account_id, category_id, kind, amount_poisha, occurred_on, merchant, client_request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      randomUUID(), userId, account, categories.get(category)!, kind, Math.round(taka * 100), date, merchant, randomUUID())
  }
  transaction(db, () => {
    run(db, "INSERT INTO accounts (id, user_id, name, kind, opening_balance_poisha) VALUES (?, ?, 'City Bank', 'bank', 18000000)", bank, userId)
    run(db, "INSERT INTO accounts (id, user_id, name, kind, opening_balance_poisha) VALUES (?, ?, 'bKash', 'mobile_wallet', 450000)", bkash, userId)
    run(db, 'UPDATE accounts SET opening_balance_poisha = 300000 WHERE id = ?', cash)
    run(db, 'UPDATE user_settings SET savings_buffer_poisha = 10000000 WHERE user_id = ?', userId)
    const start = addMonths(`${monthOf(today)}-01`, -5)
    for (let month = 0; month < 6; month++) {
      const first = addMonths(start, month)
      add(addDays(first, 0), 'income', 'Salary', 85000, bank, 'Employer payroll')
      add(addDays(first, 4), 'expense', 'Housing', 22000, bank, 'Rent')
      add(addDays(first, 9), 'expense', 'Utilities', 1800 + Math.round(random() * 600), bkash, 'DESCO electricity')
      add(addDays(first, 11), 'expense', 'Mobile & internet', 1200, bkash, 'Link3 internet')
      if (month % 2 === 0) add(addDays(first, 18), 'income', 'Freelance', 12000 + Math.round(random() * 8000), bank, 'Client invoice')
      for (let day = 0; day < 28; day++) {
        const date = addDays(first, day)
        if (random() < 0.7) add(date, 'expense', 'Food', 150 + Math.round(random() * 450), cash, random() < 0.5 ? 'Lunch' : null)
        if (random() < 0.45) add(date, 'expense', 'Transport', 80 + Math.round(random() * 300), bkash, random() < 0.5 ? 'Pathao' : 'CNG')
        if (day % 7 === 2) add(date, 'expense', 'Groceries', 1500 + Math.round(random() * 2500), cash, 'Shwapno')
        if (random() < 0.06) add(date, 'expense', 'Shopping', 800 + Math.round(random() * 3500), bank, null)
        if (random() < 0.05) add(date, 'expense', 'Entertainment', 300 + Math.round(random() * 900), bkash, null)
      }
    }
    const month = monthOf(today)
    for (const [name, taka] of [['Food', 9000], ['Groceries', 9000], ['Transport', 5000], ['Shopping', 4000], ['Entertainment', 2000]] as const) {
      run(db, 'INSERT INTO budgets (id, user_id, category_id, month, amount_poisha) VALUES (?, ?, ?, ?, ?)', randomUUID(), userId, categories.get(name)!, month, taka * 100)
    }
    const nextMonthFirst = addMonths(`${month}-01`, 1)
    run(db, `INSERT INTO recurring_rules (id, user_id, name, kind, amount_poisha, account_id, category_id, frequency, anchor_day, next_due_on, remind_days_before)
             VALUES (?, ?, 'Rent', 'expense', 2200000, ?, ?, 'monthly', 5, ?, 3)`, randomUUID(), userId, bank, categories.get('Housing')!, addDays(nextMonthFirst, 4))
    run(db, `INSERT INTO recurring_rules (id, user_id, name, kind, amount_poisha, account_id, category_id, frequency, anchor_day, next_due_on, remind_days_before)
             VALUES (?, ?, 'Salary', 'income', 8500000, ?, ?, 'monthly', 1, ?, NULL)`, randomUUID(), userId, bank, categories.get('Salary')!, nextMonthFirst)
  })
}
