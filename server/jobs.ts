import { randomUUID } from 'node:crypto'
import type { DB } from './db.ts'
import { all, get, run } from './db.ts'
import type { PushSender } from './push.ts'
import { cardSummaries, categoryMonths, getSettings, listAccounts } from './finance.ts'
import { listRules } from './recurring.ts'
import { addDays, addMonthsToMonth, daysBetween, minutesOfDayIn, monthOf, todayIn } from '../src/lib/dates.ts'
import { formatBDT } from '../src/lib/money.ts'
import { budgetState } from '../src/lib/monthlyInsights.ts'
import { pruneSessions } from './auth.ts'

// Reminders are queued with a unique dedupe key per intended event, so running the
// scheduler again (or twice at once) never queues the same event twice. Delivery
// claims each row with a pending → sending transition before sending, so a row
// is sent at most once.

type NotificationKind = 'bill' | 'budget' | 'recurring_review' | 'test'
type Queued = { userId: string; key: string; kind: NotificationKind; title: string; body: string; url: string; deliverAfter: string; expiresAt: string; status?: 'pending' | 'cancelled' }

const MAX_ATTEMPTS = 5
const STALE_SENDING_MS = 10 * 60_000

/** End of a local calendar day expressed as a UTC instant, for expiry. Dhaka has no DST, but stay general. */
function endOfLocalDay(date: string, timeZone: string): string {
  const probe = new Date(`${addDays(date, 1)}T00:00:00Z`)
  const offsetMinutes = (() => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(probe)
    const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(parts.find(part => part.type === 'timeZoneName')?.value ?? '')
    return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0)) : 0
  })()
  return new Date(probe.getTime() - offsetMinutes * 60_000).toISOString()
}

export function enqueue(db: DB, item: Queued): boolean {
  const result = run(db,
    `INSERT INTO notifications (id, user_id, dedupe_key, kind, title, body, url, deliver_after, expires_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, dedupe_key) DO NOTHING`,
    randomUUID(), item.userId, item.key, item.kind, item.title, item.body, item.url, item.deliverAfter, item.expiresAt, item.status ?? 'pending')
  return result.changes === 1
}

const dueText = (days: number) => (days === 0 ? 'due today' : days === 1 ? 'due tomorrow' : `due in ${days} days`)

/** Queues every reminder that is currently relevant for one user. Returns the number newly queued. */
export function scheduleForUser(db: DB, userId: string, now: Date = new Date()): number {
  const settings = getSettings(db, userId)
  if (!settings.notificationsEnabled) return 0
  const today = todayIn(settings.timeZone, now)
  const nowIso = now.toISOString()
  let queued = 0

  for (const rule of listRules(db, userId)) {
    if (!rule.isActive || rule.remindersMuted) continue
    const daysUntil = daysBetween(today, rule.nextDueOn)
    if (settings.billRemindersEnabled && rule.kind === 'expense' && rule.remindDaysBefore !== null && daysUntil >= 0 && daysUntil <= rule.remindDaysBefore) {
      queued += Number(enqueue(db, {
        userId, key: `bill:${rule.id}:${rule.nextDueOn}`, kind: 'bill',
        title: `${rule.name} ${dueText(daysUntil)}`,
        body: `${formatBDT(rule.amountPoisha)} · Open Finance to record it when paid.`,
        url: '/plan', deliverAfter: nowIso, expiresAt: endOfLocalDay(rule.nextDueOn, settings.timeZone),
      }))
    }
    // Rules without an advance reminder get one review prompt on the due date.
    if (settings.recurringReviewEnabled && rule.remindDaysBefore === null && daysUntil <= 0) {
      queued += Number(enqueue(db, {
        userId, key: `review:${rule.id}:${rule.nextDueOn}`, kind: 'recurring_review',
        title: `Review ${rule.name}`,
        body: `${formatBDT(rule.amountPoisha)} ${rule.kind} is ready to confirm or skip.`,
        url: '/plan', deliverAfter: nowIso, expiresAt: endOfLocalDay(addDays(rule.nextDueOn, 7), settings.timeZone),
      }))
    }
  }

  // Credit card payments are bills: same switch, one reminder per statement.
  if (settings.billRemindersEnabled) {
    const accounts = new Map(listAccounts(db, userId).map(account => [account.id, account]))
    for (const card of cardSummaries(db, userId)) {
      const account = accounts.get(card.accountId)
      const statement = card.statement
      if (!account || account.dueReminderDays === null || !statement || statement.remainingPoisha === 0) continue
      if (statement.daysUntilDue < 0 || statement.daysUntilDue > account.dueReminderDays) continue
      const minimum = statement.minimumRemainingPoisha
      queued += Number(enqueue(db, {
        userId, key: `card:${account.id}:${statement.dueOn}`, kind: 'bill',
        title: `${account.name} payment ${dueText(statement.daysUntilDue)}`,
        body: `${formatBDT(statement.remainingPoisha)} to pay${minimum ? ` (minimum ${formatBDT(minimum)})` : ''}. Record it as a transfer to the card.`,
        url: '/', deliverAfter: nowIso, expiresAt: endOfLocalDay(statement.dueOn, settings.timeZone),
      }))
    }
  }

  if (settings.budgetAlertsEnabled) {
    const month = monthOf(today)
    const lastDay = addDays(`${addMonthsToMonth(month, 1)}-01`, -1)
    const names = new Map(all<{ id: string; name: string }>(db, 'SELECT id, name FROM categories WHERE user_id = ?', userId).map(row => [row.id, row.name]))
    for (const row of categoryMonths(db, userId, month)) {
      const state = budgetState(row.spentPoisha, row.budgetPoisha)
      if (state === 'none' || state === 'ok' || !row.budgetPoisha) continue
      const name = names.get(row.categoryId) ?? 'A category'
      const expiresAt = endOfLocalDay(lastDay, settings.timeZone)
      const base = { userId, kind: 'budget' as const, url: '/insights', deliverAfter: nowIso, expiresAt }
      if (state === 'near') {
        queued += Number(enqueue(db, { ...base, key: `budget:${row.categoryId}:${month}:80`, title: `${name} is near its budget`,
          body: `${formatBDT(row.spentPoisha)} of ${formatBDT(row.budgetPoisha)} spent this month (${Math.floor((row.spentPoisha * 100) / row.budgetPoisha)}%).` }))
      } else {
        // Crossing straight to 100% suppresses the 80% alert so only one arrives.
        enqueue(db, { ...base, key: `budget:${row.categoryId}:${month}:80`, title: '', body: '', status: 'cancelled' })
        queued += Number(enqueue(db, { ...base, key: `budget:${row.categoryId}:${month}:100`,
          title: state === 'over' ? `${name} is over budget` : `${name} budget reached`,
          body: `${formatBDT(row.spentPoisha)} spent against a ${formatBDT(row.budgetPoisha)} budget this month.` }))
      }
    }
  }
  return queued
}

export function inQuietHours(start: string | null, end: string | null, minutes: number): boolean {
  if (!start || !end || start === end) return false
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
  const from = toMinutes(start)
  const to = toMinutes(end)
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to
}

const KIND_SETTING = { bill: 'billRemindersEnabled', budget: 'budgetAlertsEnabled', recurring_review: 'recurringReviewEnabled' } as const

type PendingRow = { id: string; user_id: string; dedupe_key: string; kind: NotificationKind; title: string; body: string; url: string }

export type DeliveryReport = { sent: number; deferred: number; expired: number; cancelled: number; failed: number; errors: number }

const logError = (what: string, id: string, error: unknown) => console.error(`${what} ${id} failed:`, error instanceof Error ? error.message : error)

/**
 * Sends due notifications, respecting quiet hours and each person's toggles: everyone's, or
 * only `onlyUserId`'s. A problem with one notification never stops the others.
 */
export async function deliverPending(db: DB, push: PushSender, now: Date = new Date(), onlyUserId: string | null = null): Promise<DeliveryReport> {
  const report: DeliveryReport = { sent: 0, deferred: 0, expired: 0, cancelled: 0, failed: 0, errors: 0 }
  const nowIso = now.toISOString()
  report.expired = Number(run(db, "UPDATE notifications SET status = 'expired' WHERE status = 'pending' AND expires_at <= ? AND user_id = COALESCE(?, user_id)", nowIso, onlyUserId).changes)
  // A row stuck in "sending" means a run stopped mid-send. Don't resend: it may have arrived.
  report.failed += Number(run(db, "UPDATE notifications SET status = 'failed', last_error = 'interrupted' WHERE status = 'sending' AND claimed_at <= ? AND user_id = COALESCE(?, user_id)",
    new Date(now.getTime() - STALE_SENDING_MS).toISOString(), onlyUserId).changes)

  const pending = all<PendingRow>(db, "SELECT id, user_id, dedupe_key, kind, title, body, url FROM notifications WHERE status = 'pending' AND deliver_after <= ? AND user_id = COALESCE(?, user_id) ORDER BY created_at", nowIso, onlyUserId)
  for (const row of pending) {
    try {
      await deliverOne(db, push, row, now, report)
    } catch (error) {
      report.errors++
      logError('Notification', row.id, error)
    }
  }
  return report
}

async function deliverOne(db: DB, push: PushSender, row: PendingRow, now: Date, report: DeliveryReport) {
  const nowIso = now.toISOString()
  const settings = getSettings(db, row.user_id)
  if (row.kind !== 'test' && (!settings.notificationsEnabled || !settings[KIND_SETTING[row.kind]])) {
    run(db, "UPDATE notifications SET status = 'cancelled' WHERE id = ? AND status = 'pending'", row.id)
    report.cancelled++
    return
  }
  if (row.kind !== 'test' && inQuietHours(settings.quietHoursStart, settings.quietHoursEnd, minutesOfDayIn(settings.timeZone, now))) {
    report.deferred++
    return
  }
  const targets = all<{ id: string; endpoint: string; p256dh: string; auth: string }>(db, 'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?', row.user_id)
  if (!targets.length || !push.configured) {
    report.deferred++
    return
  }
  const claimed = run(db, "UPDATE notifications SET status = 'sending', attempts = attempts + 1, claimed_at = ? WHERE id = ? AND status = 'pending'", nowIso, row.id).changes === 1
  if (!claimed) return

  let delivered = false
  for (const target of targets) {
    const outcome = await push.send(target, { title: row.title, body: row.body, url: row.url, tag: row.dedupe_key }, row.dedupe_key)
    if (outcome === 'sent') {
      delivered = true
      run(db, 'UPDATE push_subscriptions SET last_success_at = ?, failure_count = 0 WHERE id = ?', nowIso, target.id)
    } else if (outcome === 'gone') {
      run(db, 'DELETE FROM push_subscriptions WHERE id = ?', target.id)
    } else {
      run(db, 'UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = ?', target.id)
    }
  }
  if (delivered) {
    run(db, "UPDATE notifications SET status = 'sent', sent_at = ? WHERE id = ?", nowIso, row.id)
    report.sent++
  } else {
    const attempts = get<{ attempts: number }>(db, 'SELECT attempts FROM notifications WHERE id = ?', row.id)!.attempts
    const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'pending'
    run(db, "UPDATE notifications SET status = ?, last_error = 'push_failed' WHERE id = ?", status, row.id)
    if (status === 'failed') report.failed++
    else report.deferred++
  }
}

export async function runJobs(db: DB, push: PushSender, now: Date = new Date()) {
  let queued = 0
  let scheduleErrors = 0
  for (const user of all<{ id: string }>(db, 'SELECT id FROM users')) {
    // One person's records must never stop everyone else's reminders.
    try {
      queued += scheduleForUser(db, user.id, now)
    } catch (error) {
      scheduleErrors++
      logError('Scheduling for user', user.id, error)
    }
  }
  const delivery = await deliverPending(db, push, now)
  pruneSessions(db)
  // Finished links hold an email and a name; keep them only for a month after they expire.
  run(db, 'DELETE FROM user_links WHERE expires_at < ?', new Date(now.getTime() - 30 * 86_400_000).toISOString())
  run(db, "DELETE FROM notifications WHERE status IN ('sent', 'expired', 'cancelled', 'failed') AND created_at < ?", new Date(now.getTime() - 180 * 86_400_000).toISOString())
  return { queued, ...delivery, errors: delivery.errors + scheduleErrors }
}
