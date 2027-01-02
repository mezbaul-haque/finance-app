import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { AppContext } from '../app.ts'
import { HttpError } from '../app.ts'
import * as s from '../schemas.ts'
import { CHAT_LOG_LEVEL, chatNotFound, chatSchemas } from './chat.ts'
import { confirmPassword, ownerOnly } from './members.ts'

type Req<Body = unknown, Params = unknown> = FastifyRequest<{ Body: Body; Params: Params }>

const REMOTE_TIMEOUT_MS = 5000

/**
 * This copy's owner manages another copy's members (FINANCE_REMOTE_ADMIN_URL/TOKEN).
 * The browser only ever talks to this server. This server calls the other copy's
 * private admin listener with the shared key, after checking this owner's password
 * for resets and removals. The paths match `peopleRoutes` in members.ts
 * and `chatRoutes` in chat.ts.
 */
export async function remoteAdminRoutes(app: FastifyInstance, { db, config, fetch: fetchImpl = fetch }: AppContext) {
  const remote = config.remoteAdmin
  if (!remote) return

  async function forward(reply: FastifyReply, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) {
    let response: Response
    try {
      response = await fetchImpl(`${remote!.url}/admin${path}`, {
        method,
        headers: { authorization: `Bearer ${remote!.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
      })
    } catch {
      throw new HttpError(502, 'remote_unreachable', 'The other Finance copy can’t be reached right now. Try again in a moment.')
    }
    // Never pass a 401 through: the app would take it as this owner being signed out.
    if (response.status === 401 || response.status === 403) {
      throw new HttpError(502, 'remote_auth_failed', 'The other Finance copy refused this copy’s admin key. Check FINANCE_REMOTE_ADMIN_TOKEN.')
    }
    const payload = await response.json().catch(() => null) as { error?: string; message?: string } | null
    if (!response.ok) {
      if (response.status >= 500 || !payload?.error) throw new HttpError(502, 'remote_error', 'The other Finance copy had a problem. Try again in a moment.')
      throw new HttpError(response.status, payload.error, payload.message ?? 'The other Finance copy refused this.')
    }
    return reply.status(response.status).send(payload)
  }

  app.register(async scoped => {
    scoped.addHook('preHandler', ownerOnly)

    scoped.get('/people', async (_request, reply) => forward(reply, 'GET', '/people'))

    scoped.post('/invites', {
      schema: { body: s.object({ email: { type: 'string', minLength: 3, maxLength: 254 }, displayName: s.shortText(80) }, ['email']) },
    }, async (request: Req<{ email: string; displayName?: string | null }>, reply) => forward(reply, 'POST', '/invites', request.body))

    scoped.delete('/links/:id', { schema: { params: s.idParams } }, async (request: Req<unknown, { id: string }>, reply) =>
      forward(reply, 'DELETE', `/links/${request.params.id}`))

    for (const action of ['reset-link', 'remove'] as const) {
      scoped.post(`/people/:id/${action}`, {
        schema: { params: s.idParams, body: s.object({ password: { type: 'string', minLength: 1, maxLength: 512 } }, ['password']) },
      }, async (request: Req<{ password: string }, { id: string }>, reply) => {
        await confirmPassword(db, request, request.body.password)
        return forward(reply, 'POST', `/people/${request.params.id}/${action}`, {})
      })
    }
  }, { prefix: '/api/remote-admin' })

  app.register(async scoped => {
    scoped.addHook('preHandler', async request => {
      if (request.user.role !== 'owner') throw chatNotFound()
    })

    type Chat<Query = unknown> = FastifyRequest<{ Params: { id: string }; Querystring: Query }>
    type OneMessage = FastifyRequest<{ Params: { id: string; messageId: number } }>
    const thread = (request: Chat) => `/chat/threads/${request.params.id}`
    const message = (request: OneMessage) => `/chat/threads/${request.params.id}/messages/${request.params.messageId}`

    scoped.get('/threads', async (_request, reply) => forward(reply, 'GET', '/chat/threads'))
    scoped.get('/threads/:id/messages', { schema: chatSchemas.page }, async (request: Chat<{ limit: number; known: string }>, reply) =>
      forward(reply, 'GET', `${thread(request)}/messages?limit=${request.query.limit}&known=${request.query.known}`))
    scoped.post('/threads/:id/messages', { schema: chatSchemas.send }, async (request: Chat, reply) => forward(reply, 'POST', `${thread(request)}/messages`, request.body))
    scoped.post('/threads/:id/read', { schema: chatSchemas.read }, async (request: Chat, reply) => forward(reply, 'POST', `${thread(request)}/read`, request.body))
    scoped.post('/threads/:id/typing', { schema: chatSchemas.typing }, async (request: Chat, reply) => forward(reply, 'POST', `${thread(request)}/typing`, {}))
    scoped.patch('/threads/:id/messages/:messageId', { schema: chatSchemas.edit }, async (request: OneMessage, reply) => forward(reply, 'PATCH', message(request), request.body))
    scoped.put('/threads/:id/messages/:messageId/reactions', { schema: chatSchemas.react }, async (request: OneMessage, reply) => forward(reply, 'PUT', `${message(request)}/reactions`, request.body))
    scoped.delete('/threads/:id/messages/:messageId', { schema: chatSchemas.remove }, async (request: OneMessage, reply) => forward(reply, 'DELETE', message(request)))
  }, { prefix: '/api/chat', logLevel: CHAT_LOG_LEVEL })
}
