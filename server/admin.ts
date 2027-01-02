import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { Config } from './config.ts'
import type { DB } from './db.ts'
import { errorHandler, HttpError, logSerializers } from './app.ts'
import { CHAT_LOG_LEVEL, chatRoutes } from './routes/chat.ts'
import { peopleRoutes } from './routes/members.ts'

/**
 * The private admin listener (FINANCE_ADMIN_PORT), through which another copy's owner
 * manages this copy's members. Start it on 127.0.0.1 only, and never route it through
 * the tunnel: tunnel traffic also arrives from loopback, so the port itself is the boundary.
 * Every request needs `Authorization: Bearer <token>`; only the token's SHA-256 is configured here.
 * It serves only the people operations and the members' chat with that owner:
 * no sessions, no static files, no financial records.
 */
export function buildAdminApp({ db, config }: { db: DB; config: Config }): FastifyInstance {
  if (!config.admin) throw new Error('The admin listener needs FINANCE_ADMIN_PORT and FINANCE_ADMIN_TOKEN_SHA256.')
  const expected = Buffer.from(config.admin.tokenSha256, 'hex')
  const app = Fastify({
    logger: config.production ? { level: 'info', redact: ['req.headers.authorization'], serializers: logSerializers } : false,
    bodyLimit: 16 * 1024,
    trustProxy: false,
  })

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const header = request.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    const actual = createHash('sha256').update(token).digest()
    if (!token || !timingSafeEqual(actual, expected)) throw new HttpError(401, 'unauthorized', 'A valid admin key is required.')
  })
  app.setErrorHandler(errorHandler)
  app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: 'not_found', message: 'Not found.' }))

  // Links point at this copy's public address, which is where the person opens them.
  app.register(async scoped => peopleRoutes(scoped, { db, origin: config.allowedOrigins[0], source: 'remote', requirePassword: false }), { prefix: '/admin' })
  app.register(async scoped => chatRoutes(scoped, { db, side: 'manager' }), { prefix: '/admin/chat', logLevel: CHAT_LOG_LEVEL })
  return app
}
