import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { clientIp, HttpError } from '../app.ts'
import type { DB } from '../db.ts'
import { get, transaction } from '../db.ts'
import {
  MIN_PASSWORD_LENGTH, attemptSucceeded, clearedSessionCookie, consumeLink, createSession, endPreviousSession, hashPassword, hashToken, insertUser, inspectLink, isThrottled,
  recordFailure, sessionCookie, setPasswordHash, startAttempt, verifyPassword,
} from '../auth.ts'
import type { Source } from '../people.ts'
import { invite, listPeople, logAction, removeMember, resetLink, revokeLink } from '../people.ts'
import * as s from '../schemas.ts'
import type { CreatedLink, LinkInfo, PeopleList } from '../../src/lib/api-types.ts'

type Req<Body = unknown, Params = unknown> = FastifyRequest<{ Body: Body; Params: Params }>

export const LINK_PATHS = ['/api/links/inspect', '/api/links/accept']

const password = { type: 'string', minLength: 1, maxLength: 512 } as const
const tokenField = { type: 'string', minLength: 10, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' } as const

const tooMany = () => new HttpError(429, 'too_many_attempts', 'Too many attempts. Wait 15 minutes and try again.')

/**
 * Checks the signed-in user's password again before a sensitive action. Wrong
 * passwords count towards the same throttle as sign-in. 403, not 401, so the app
 * doesn't treat a typo as being signed out.
 */
export async function confirmPassword(db: DB, request: FastifyRequest, given: string | undefined) {
  const { email, id } = request.user
  const ip = clientIp(request)
  if (!startAttempt(email, ip)) throw tooMany()
  const row = get<{ password_hash: string }>(db, 'SELECT password_hash FROM users WHERE id = ?', id)
  if (!given || !row || !(await verifyPassword(given, row.password_hash))) {
    throw new HttpError(403, 'wrong_password', 'That password isn’t right.')
  }
  attemptSucceeded(email, ip)
}

export const ownerOnly = async (request: FastifyRequest) => {
  if (request.user?.role !== 'owner') throw new HttpError(403, 'owner_only', 'Only the owner can manage people.')
}

/**
 * The five people operations, mounted under a prefix: `/api/admin` for the owner of
 * this copy and `/admin` on the private listener another copy uses. Same shapes on both.
 * With `requirePassword`, resets and removals need the signed-in owner's password.
 */
export function peopleRoutes(app: FastifyInstance, options: { db: DB; origin: string; source: Source; requirePassword: boolean }) {
  const { db, origin, source, requirePassword } = options
  const confirm = (request: FastifyRequest, given: string | undefined) => (requirePassword ? confirmPassword(db, request, given) : Promise.resolve())

  app.get('/people', async (): Promise<PeopleList> => listPeople(db))

  app.post('/invites', {
    schema: { body: s.object({ email: { type: 'string', minLength: 3, maxLength: 254 }, displayName: s.shortText(80) }, ['email']) },
  }, async (request: Req<{ email: string; displayName?: string | null }>, reply): Promise<CreatedLink> => {
    reply.status(201)
    return invite(db, origin, request.body, source)
  })

  app.delete('/links/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>) => {
    revokeLink(db, request.params.id, source)
    return { ok: true }
  })

  app.post('/people/:id/reset-link', {
    schema: { params: s.idParams, body: s.object({ password }) },
  }, async (request: Req<{ password?: string }, { id: string }>, reply): Promise<CreatedLink> => {
    await confirm(request, request.body?.password)
    reply.status(201)
    return resetLink(db, origin, request.params.id, source)
  })

  app.post('/people/:id/remove', {
    schema: { params: s.idParams, body: s.object({ password }) },
  }, async (request: Req<{ password?: string }, { id: string }>) => {
    await confirm(request, request.body?.password)
    return removeMember(db, request.params.id, source)
  })
}

export async function memberRoutes(app: FastifyInstance, { db, config }: AppContext) {
  const origin = config.allowedOrigins[0]

  // ---- Your own account (every copy) -------------------------------------------------

  /** Changing your password signs out your other devices and stops their notifications. This device (`endpoint`) keeps both. */
  app.post('/api/account/password', {
    schema: { body: s.object({ currentPassword: password, newPassword: password, endpoint: { type: 'string', maxLength: 1000 } }, ['currentPassword', 'newPassword']) },
  }, async (request: Req<{ currentPassword: string; newPassword: string; endpoint?: string }>, reply: FastifyReply) => {
    await confirmPassword(db, request, request.body.currentPassword)
    if (request.body.newPassword.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, 'weak_password', `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
    setPasswordHash(db, request.user.id, await hashPassword(request.body.newPassword), request.body.endpoint)
    logAction(db, 'self', 'change_password', request.user.email)
    reply.header('Set-Cookie', sessionCookie(createSession(db, request.user.id, request.headers['user-agent']), config.cookieSecure))
    return { ok: true }
  })

  if (!config.membersEnabled) return

  // ---- Invitation and reset links (public) ------------------------------------------

  /** Throttled per link and per address. Tokens are 256-bit, so this guards against noise, not guessing. */
  const linkFor = (request: FastifyRequest, token: string) => {
    const key = `link:${hashToken(token).slice(0, 16)}`
    const ip = clientIp(request)
    if (isThrottled(key, ip)) throw tooMany()
    const link = inspectLink(db, token)
    if (!link) {
      recordFailure(key, ip)
      throw new HttpError(404, 'link_invalid', 'This link has expired or was already used. Ask for a new one.')
    }
    return link
  }

  app.post('/api/links/inspect', {
    schema: { body: s.object({ token: tokenField }, ['token']) },
  }, async (request: Req<{ token: string }>): Promise<LinkInfo> => {
    const link = linkFor(request, request.body.token)
    return { purpose: link.purpose, email: link.email, displayName: link.displayName, expiresAt: link.expiresAt }
  })

  /** Joins with an invitation, or sets a new password with a reset link; either way the person is signed in. */
  app.post('/api/links/accept', {
    schema: { body: s.object({ token: tokenField, password, displayName: s.shortText(80) }, ['token', 'password']) },
  }, async (request: Req<{ token: string; password: string; displayName?: string | null }>, reply: FastifyReply) => {
    const link = linkFor(request, request.body.token)
    if (request.body.password.length < MIN_PASSWORD_LENGTH) throw new HttpError(400, 'weak_password', `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
    const passwordHash = await hashPassword(request.body.password)
    const userId = transaction(db, () => {
      if (!consumeLink(db, link.id)) throw new HttpError(404, 'link_invalid', 'This link has expired or was already used. Ask for a new one.')
      if (link.purpose === 'invite') {
        if (get(db, 'SELECT 1 FROM users WHERE email = ?', link.email)) throw new HttpError(409, 'account_exists', 'An account with this email already exists. Sign in instead.')
        const id = insertUser(db, { email: link.email, passwordHash, displayName: request.body.displayName?.trim() || link.displayName, role: 'member' })
        logAction(db, 'self', 'join', link.email)
        return id
      }
      if (!link.userId || !get(db, 'SELECT 1 FROM users WHERE id = ?', link.userId)) throw new HttpError(404, 'link_invalid', 'This link has expired or was already used. Ask for a new one.')
      setPasswordHash(db, link.userId, passwordHash)
      logAction(db, 'self', 'reset_password', link.email)
      return link.userId
    })
    endPreviousSession(db, request.headers.cookie)
    reply.header('Set-Cookie', sessionCookie(createSession(db, userId, request.headers['user-agent']), config.cookieSecure))
    const user = get<{ id: string; email: string; display_name: string | null; role: 'owner' | 'member' }>(db, 'SELECT id, email, display_name, role FROM users WHERE id = ?', userId)!
    return { user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } }
  })

  /** A member can delete their own account and every record in it. The owner can't. */
  app.post('/api/account/delete', {
    schema: { body: s.object({ password }, ['password']) },
  }, async (request: Req<{ password: string }>, reply: FastifyReply) => {
    if (request.user.role !== 'member') throw new HttpError(400, 'cannot_delete_owner', 'The owner account can’t be deleted here.')
    await confirmPassword(db, request, request.body.password)
    removeMember(db, request.user.id, 'self')
    reply.header('Set-Cookie', clearedSessionCookie(config.cookieSecure))
    return { ok: true }
  })

  // ---- The owner manages people ---------------------------------------------------

  app.register(async scoped => {
    scoped.addHook('preHandler', ownerOnly)
    peopleRoutes(scoped, { db, origin, source: 'owner', requirePassword: true })
  }, { prefix: '/api/admin' })
}
