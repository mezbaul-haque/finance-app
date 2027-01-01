import type { FastifyInstance, FastifyRequest } from 'fastify'
import { HttpError } from '../app.ts'
import type { DB } from '../db.ts'
import { all, get, run, transaction } from '../db.ts'
import * as s from '../schemas.ts'
import type { ChatMessage, ChatPage, ChatThread, ChatThreads } from '../../src/lib/api-types.ts'

type Side = ChatThreads['side']
type Req<Body = unknown, Params = unknown, Query = unknown> = FastifyRequest<{ Body: Body; Params: Params; Querystring: Query }>
type MessageRow = { id: number; sender: Side; body: string; created_at: string }

// Shared with the managing copy, which checks requests the same way before forwarding them.
export const chatSchemas = {
  page: { params: s.idParams, querystring: s.object({ limit: { type: 'integer', minimum: 1, maximum: 10_000, default: 100 } }) },
  send: { params: s.idParams, body: s.object({ clientRequestId: s.requestId, body: { type: 'string', minLength: 1, maxLength: 2000 } }, ['clientRequestId', 'body']) },
  remove: { params: s.object({ id: s.id, messageId: { type: 'integer', minimum: 1 } }, ['id', 'messageId']) },
}

/** Chat isn't mentioned in the app, so people without it get the same answer as for an unknown address. */
export const chatNotFound = () => new HttpError(404, 'not_found', 'Not found.')

/**
 * The conversations between this copy's members and the owner of the copy that manages it.
 * Mounted twice: `/api/chat` for a signed-in member, who reaches only their own conversation,
 * and `/admin/chat` on the private listener for the other copy's owner. Who sent a message
 * always comes from `side`, never from the request.
 */
export function chatRoutes(app: FastifyInstance, { db, side }: { db: DB; side: Side }) {
  const toMessage = (row: MessageRow): ChatMessage => ({ id: row.id, mine: row.sender === side, body: row.body, createdAt: row.created_at })

  if (side === 'member') {
    app.addHook('preHandler', async request => {
      if (request.user.role !== 'member') throw chatNotFound()
    })
  }

  /** The conversation's member, if this caller may open it. */
  const memberOf = (request: FastifyRequest, id: string): string => {
    const allowed = side === 'manager' || request.user.id === id
    if (!allowed || !get(db, "SELECT 1 FROM users WHERE id = ? AND role = 'member'", id)) throw new HttpError(404, 'not_found', 'That conversation was not found.')
    return id
  }

  app.get('/threads', async (request): Promise<ChatThreads> => {
    const people = side === 'manager'
      ? all<{ id: string; email: string; display_name: string | null }>(db, "SELECT id, email, display_name FROM users WHERE role = 'member' ORDER BY created_at")
      : [{ id: request.user.id, email: '', display_name: null }]
    const threads = people.map((person): ChatThread => {
      const last = get<MessageRow>(db, 'SELECT id, sender, body, created_at FROM chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT 1', person.id)
      return { id: person.id, name: person.display_name || person.email || null, lastMessage: last ? toMessage(last) : null }
    })
    return { side, threads: threads.sort((a, b) => (b.lastMessage?.id ?? 0) - (a.lastMessage?.id ?? 0)) }
  })

  app.get('/threads/:id/messages', { schema: chatSchemas.page }, async (request: Req<unknown, { id: string }, { limit: number }>): Promise<ChatPage> => {
    const { limit } = request.query
    const rows = all<MessageRow>(db, 'SELECT id, sender, body, created_at FROM chat_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?', memberOf(request, request.params.id), limit + 1)
    return { messages: rows.slice(0, limit).reverse().map(toMessage), hasEarlier: rows.length > limit }
  })

  app.post('/threads/:id/messages', { schema: chatSchemas.send }, async (request: Req<{ clientRequestId: string; body: string }, { id: string }>, reply): Promise<ChatMessage> => {
    const userId = memberOf(request, request.params.id)
    const { clientRequestId } = request.body
    const body = request.body.body.trim()
    if (!body) throw new HttpError(400, 'empty_message', 'Write a message first.')
    return transaction(db, () => {
      const find = () => get<MessageRow>(db, 'SELECT id, sender, body, created_at FROM chat_messages WHERE user_id = ? AND sender = ? AND client_request_id = ?', userId, side, clientRequestId)
      const existing = find()
      if (existing) {
        if (existing.body !== body) throw new HttpError(409, 'request_id_reused', 'This was already used for a different message.')
        return toMessage(existing)
      }
      run(db, 'INSERT INTO chat_messages (user_id, sender, body, client_request_id) VALUES (?, ?, ?, ?)', userId, side, body, clientRequestId)
      reply.status(201)
      return toMessage(find()!)
    })
  })

  app.delete('/threads/:id/messages/:messageId', { schema: chatSchemas.remove }, async (request: Req<unknown, { id: string; messageId: number }>) => {
    const { changes } = run(db, 'DELETE FROM chat_messages WHERE id = ? AND user_id = ? AND sender = ?', request.params.messageId, memberOf(request, request.params.id), side)
    if (!changes) throw new HttpError(404, 'not_found', 'That message was not found.')
    return { ok: true }
  })
}
