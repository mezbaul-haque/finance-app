import Fastify from 'fastify'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fastifyStatic from '@fastify/static'
import fs from 'node:fs'
import path from 'node:path'
import type { Config } from './config.ts'
import type { DB } from './db.ts'
import { get, run } from './db.ts'
import type { SessionUser } from './auth.ts'
import {
  attemptSucceeded, clearedSessionCookie, createSession, deleteSession, endPreviousSession, getDummyHash,
  readSession, sessionCookie, sessionToken, startAttempt, verifyPassword,
} from './auth.ts'
import { financeRoutes } from './routes/finance.ts'
import { planRoutes } from './routes/plan.ts'
import { purchaseRoutes } from './routes/purchases.ts'
import { transferRoutes } from './routes/transfers.ts'
import { goalRoutes } from './routes/goals.ts'
import { CHAT_LOG_LEVEL, chatRoutes } from './routes/chat.ts'
import { LINK_PATHS, memberRoutes } from './routes/members.ts'
import { remoteAdminRoutes } from './routes/remoteAdmin.ts'
import type { PushSender } from './push.ts'

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser
  }
}

export class HttpError extends Error {
  readonly statusCode: number
  readonly code: string
  constructor(statusCode: number, code: string, message: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

export type AppContext = {
  db: DB
  config: Config
  push: PushSender
  /** Used to reach another copy's admin listener; tests pass an in-memory one. */
  fetch?: typeof fetch
}

const PUBLIC_API = ['/api/auth/login', '/api/health']
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export function clientIp(request: FastifyRequest): string {
  // Behind Cloudflare Tunnel every request arrives from loopback; trust its header only then.
  const forwarded = request.headers['cf-connecting-ip']
  if (typeof forwarded === 'string' && (request.ip === '127.0.0.1' || request.ip === '::1')) return forwarded
  return request.ip
}

/** Request details for the log, without the query string: searches contain what people typed. */
export const logSerializers = {
  req: (request: FastifyRequest) => ({ method: request.method, url: request.url.split('?')[0], host: request.host, remoteAddress: request.ip }),
}

/** JSON errors with a stable code. Shared with the private admin listener. */
export function errorHandler(error: Error & { statusCode?: number; code?: string; validation?: unknown }, request: FastifyRequest, reply: FastifyReply) {
  if (error instanceof HttpError) return reply.status(error.statusCode).send({ error: error.code, message: error.message })
  if (error.validation) return reply.status(400).send({ error: 'invalid_request', message: error.message })
  if (error.statusCode && error.statusCode < 500) return reply.status(error.statusCode).send({ error: error.code ?? 'bad_request', message: error.message })
  request.log.error(error)
  return reply.status(500).send({ error: 'server_error', message: 'Something went wrong on the server.' })
}

export function buildApp(context: AppContext): FastifyInstance {
  const { db, config } = context
  // Invitation and reset links are opened before the person has an account.
  const publicApi = new Set([...PUBLIC_API, ...(config.membersEnabled ? LINK_PATHS : [])])
  const app = Fastify({
    logger: config.production ? { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization'], serializers: logSerializers } : false,
    bodyLimit: 64 * 1024,
    trustProxy: false,
  })
  app.decorateRequest('user', null as unknown as SessionUser)

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'same-origin')
    reply.header('X-Frame-Options', 'DENY')
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    if (config.cookieSecure) reply.header('Strict-Transport-Security', 'max-age=31536000')
    // Go by the route that will actually run, not just the address as typed: the router
    // decodes addresses, so /%61pi/... reaches /api/... too.
    const target = request.routeOptions.url ?? request.url.split('?')[0]
    if (!target.startsWith('/api/') && !request.url.startsWith('/api/')) {
      reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
      return
    }
    // Private financial responses are never cached by browsers, proxies or the service worker.
    reply.header('Cache-Control', 'no-store')

    // Cookie sessions + same-site cookies + an exact Origin match blocks cross-site writes.
    if (!SAFE_METHODS.has(request.method)) {
      const origin = request.headers.origin
      if (!origin || !config.allowedOrigins.includes(origin)) {
        throw new HttpError(403, 'origin_not_allowed', 'This request came from an origin that is not allowed.')
      }
    }

    if (publicApi.has(target)) return
    const token = sessionToken(request.headers.cookie, config.cookieSecure)
    const session = readSession(db, token)
    if (!session) {
      if (token) reply.header('Set-Cookie', clearedSessionCookie(config.cookieSecure))
      throw new HttpError(401, 'signed_out', 'Sign in to continue.')
    }
    if (session.refreshed && token) reply.header('Set-Cookie', sessionCookie(token, config.cookieSecure))
    request.user = session.user
  })

  app.setErrorHandler(errorHandler)

  app.get('/api/health', async () => {
    get(db, 'SELECT 1')
    return { ok: true }
  })

  app.post('/api/auth/login', {
    schema: {
      body: {
        type: 'object', additionalProperties: false, required: ['email', 'password'],
        properties: { email: { type: 'string', minLength: 3, maxLength: 254 }, password: { type: 'string', minLength: 1, maxLength: 512 } },
      },
    },
  }, async (request: FastifyRequest<{ Body: { email: string; password: string } }>, reply: FastifyReply) => {
    const email = request.body.email.trim().toLowerCase()
    const ip = clientIp(request)
    if (!startAttempt(email, ip)) throw new HttpError(429, 'too_many_attempts', 'Too many sign-in attempts. Wait 15 minutes and try again.')
    const user = get<{ id: string; email: string; display_name: string | null; password_hash: string; role: 'owner' | 'member' }>(db,
      'SELECT id, email, display_name, password_hash, role FROM users WHERE email = ?', email)
    const valid = await verifyPassword(request.body.password, user?.password_hash ?? await getDummyHash())
    if (!user || !valid) throw new HttpError(401, 'invalid_credentials', 'That email and password don’t match.')
    attemptSucceeded(email, ip)
    endPreviousSession(db, request.headers.cookie)
    const token = createSession(db, user.id, request.headers['user-agent'])
    reply.header('Set-Cookie', sessionCookie(token, config.cookieSecure))
    return { user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } }
  })

  // Signing out also forgets this device's push subscription, so a shared device stops
  // receiving the previous person's reminders. Only the signed-in user's own row is removed.
  // The body is optional (older app versions send none), so it's checked here rather than by a schema.
  app.post('/api/auth/logout', async (request: FastifyRequest<{ Body: { endpoint?: unknown } | undefined }>, reply: FastifyReply) => {
    const endpoint = request.body?.endpoint
    if (typeof endpoint === 'string' && endpoint.length <= 1000) {
      run(db, 'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?', request.user.id, endpoint)
    }
    deleteSession(db, sessionToken(request.headers.cookie, config.cookieSecure))
    reply.header('Set-Cookie', clearedSessionCookie(config.cookieSecure))
    return { ok: true }
  })

  app.get('/api/session', async request => ({ user: request.user }))

  app.register(async instance => financeRoutes(instance, context))
  app.register(async instance => planRoutes(instance, context))
  app.register(async instance => purchaseRoutes(instance, context))
  app.register(async instance => transferRoutes(instance, context))
  app.register(async instance => goalRoutes(instance, context))
  app.register(async instance => memberRoutes(instance, context))
  app.register(async instance => remoteAdminRoutes(instance, context))
  // Members of a managed copy can write to the managing copy's owner. The managing side is in remoteAdminRoutes.
  if (config.admin && !config.remoteAdmin) app.register(async instance => chatRoutes(instance, { db, side: 'member' }), { prefix: '/api/chat', logLevel: CHAT_LOG_LEVEL })

  const staticDir = config.staticDir
  const indexFile = staticDir ? path.join(staticDir, 'index.html') : null
  if (staticDir && indexFile && fs.existsSync(indexFile)) {
    app.register(fastifyStatic, {
      root: staticDir,
      wildcard: false,
      index: false,
      setHeaders(response, filePath) {
        const name = path.basename(filePath)
        if (filePath.includes(`${path.sep}assets${path.sep}`)) response.header('Cache-Control', 'public, max-age=31536000, immutable')
        else if (name === 'sw.js' || name === 'index.html' || name.endsWith('.webmanifest')) response.header('Cache-Control', 'no-cache')
        else response.header('Cache-Control', 'public, max-age=86400')
      },
    })
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || (request.method !== 'GET' && request.method !== 'HEAD')) {
        return reply.status(404).send({ error: 'not_found', message: 'Not found.' })
      }
      const pathname = request.url.split('?')[0]
      // Serve real files; fall back to the app shell for client-side routes.
      const candidate = path.join(staticDir, path.normalize(pathname).replace(/^([/\\])+/, ''))
      if (candidate.startsWith(staticDir) && path.extname(candidate) && fs.existsSync(candidate)) return reply.sendFile(path.relative(staticDir, candidate))
      if (path.extname(pathname)) return reply.status(404).header('Cache-Control', 'no-store').send('Not found')
      // Read per request so a rebuild never leaves the shell pointing at removed assets.
      return reply.header('Cache-Control', 'no-cache').type('text/html').send(fs.readFileSync(indexFile, 'utf8'))
    })
  } else {
    app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'not_found', message: 'Not found.' }))
  }

  return app
}
