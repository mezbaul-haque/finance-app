import { randomUUID } from 'node:crypto'
import type { DB } from './db.ts'
import { all, get, run, transaction } from './db.ts'
import { HttpError } from './app.ts'
import type { LinkPurpose, Role } from './auth.ts'
import { createLink, normalizeEmail } from './auth.ts'
import type { PeopleList, PersonLink } from '../src/lib/api-types.ts'

// Managing the people of a copy with members. Every entry point (the owner's
// Settings, the private admin listener used by another copy, and the CLI) calls
// these functions, and each action is recorded in admin_actions with its source.
// Nothing here reads anyone's financial records.

export type Source = 'owner' | 'remote' | 'cli' | 'self'

export function logAction(db: DB, source: Source, action: string, targetEmail: string | null, detail: string | null = null) {
  run(db, 'INSERT INTO admin_actions (id, action, target_email, source, detail) VALUES (?, ?, ?, ?, ?)', randomUUID(), action, targetEmail, source, detail)
}

/** The link a person opens: `/join` with the token in the fragment, so it never reaches server logs. */
export const linkUrl = (origin: string, token: string) => `${origin}/join#${token}`

const pendingWhere = 'used_at IS NULL AND revoked_at IS NULL AND expires_at > ?'

export function listPeople(db: DB): PeopleList {
  const now = new Date().toISOString()
  const people = all<{ id: string; email: string; display_name: string | null; role: Role; created_at: string; last_seen_at: string | null }>(db,
    `SELECT u.id, u.email, u.display_name, u.role, u.created_at, (SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen_at
     FROM users u ORDER BY u.role = 'owner' DESC, u.created_at`)
  const links = all<{ id: string; purpose: LinkPurpose; email: string; display_name: string | null; created_at: string; expires_at: string }>(db,
    `SELECT id, purpose, email, display_name, created_at, expires_at FROM user_links WHERE ${pendingWhere} ORDER BY created_at DESC`, now)
  return {
    people: people.map(row => ({ id: row.id, email: row.email, displayName: row.display_name, role: row.role, createdAt: row.created_at, lastSeenAt: row.last_seen_at })),
    links: links.map(row => ({ id: row.id, purpose: row.purpose, email: row.email, displayName: row.display_name, createdAt: row.created_at, expiresAt: row.expires_at })),
  }
}

const emailOrError = (email: string) => {
  try {
    return normalizeEmail(email)
  } catch {
    throw new HttpError(400, 'invalid_email', 'Enter a valid email address.')
  }
}

/** Creates an invitation. The link is returned once and can't be shown again. */
export function invite(db: DB, origin: string, input: { email: string; displayName?: string | null }, source: Source): { link: PersonLink; url: string } {
  const email = emailOrError(input.email)
  return transaction(db, () => {
    if (get(db, 'SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'account_exists', 'Someone already has an account with that email.')
    if (get(db, `SELECT 1 FROM user_links WHERE purpose = 'invite' AND email = ? AND ${pendingWhere}`, email, new Date().toISOString())) {
      throw new HttpError(409, 'invite_pending', 'That email already has an invitation waiting. Revoke it to send a new one.')
    }
    const link = createLink(db, { purpose: 'invite', email, displayName: input.displayName })
    logAction(db, source, 'invite', email)
    return {
      link: { id: link.id, purpose: link.purpose, email: link.email, displayName: link.displayName, createdAt: new Date().toISOString(), expiresAt: link.expiresAt },
      url: linkUrl(origin, link.token),
    }
  })
}

/** Stops a pending invitation or reset link from working. */
export function revokeLink(db: DB, id: string, source: Source) {
  transaction(db, () => {
    const link = get<{ email: string; purpose: LinkPurpose }>(db, `SELECT email, purpose FROM user_links WHERE id = ? AND ${pendingWhere}`, id, new Date().toISOString())
    if (!link) throw new HttpError(404, 'not_found', 'That link was not found, or it was already used or expired.')
    run(db, 'UPDATE user_links SET revoked_at = ? WHERE id = ?', new Date().toISOString(), id)
    logAction(db, source, `revoke_${link.purpose}`, link.email)
  })
}

/** Creates a password-reset link for a person. Any older reset link for them stops working. */
export function resetLink(db: DB, origin: string, userId: string, source: Source): { link: PersonLink; url: string } {
  return transaction(db, () => {
    const user = get<{ email: string; display_name: string | null }>(db, 'SELECT email, display_name FROM users WHERE id = ?', userId)
    if (!user) throw new HttpError(404, 'not_found', 'That person was not found.')
    const now = new Date().toISOString()
    run(db, `UPDATE user_links SET revoked_at = ? WHERE purpose = 'reset' AND user_id = ? AND ${pendingWhere}`, now, userId, now)
    const link = createLink(db, { purpose: 'reset', email: user.email, displayName: user.display_name, userId })
    logAction(db, source, 'reset_link', user.email)
    return {
      link: { id: link.id, purpose: link.purpose, email: link.email, displayName: link.displayName, createdAt: now, expiresAt: link.expiresAt },
      url: linkUrl(origin, link.token),
    }
  })
}

/** Removes a member, their links and, through ON DELETE CASCADE, every record they kept. The owner can't be removed. */
export function removeMember(db: DB, userId: string, source: Source): { email: string } {
  return transaction(db, () => {
    const user = get<{ email: string; role: Role }>(db, 'SELECT email, role FROM users WHERE id = ?', userId)
    if (!user) throw new HttpError(404, 'not_found', 'That person was not found.')
    if (user.role !== 'member') throw new HttpError(400, 'cannot_remove_owner', 'The owner account can’t be removed.')
    run(db, 'DELETE FROM users WHERE id = ?', userId)
    // Their invitation isn't tied to the account, and holds their email and name.
    run(db, 'DELETE FROM user_links WHERE email = ?', user.email)
    logAction(db, source, source === 'self' ? 'delete_own_account' : 'remove_member', user.email)
    return { email: user.email }
  })
}
