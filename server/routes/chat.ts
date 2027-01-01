import type { FastifyInstance, FastifyRequest } from 'fastify'
import { createHash } from 'node:crypto'
import { HttpError } from '../app.ts'
import type { DB } from '../db.ts'
import { all, get, nowIso, run, transaction } from '../db.ts'
import * as s from '../schemas.ts'
import { CHAT_EMOJI } from '../../src/lib/chatEmoji.ts'
import type { ChatMessage, ChatPage, ChatSent, ChatThread, ChatThreads } from '../../src/lib/api-types.ts'

type Side = ChatThreads['side']
type Req<Body = unknown, Params = { id: string }, Query = unknown> = FastifyRequest<{ Body: Body; Params: Params; Querystring: Query }>
type MessageParams = { id: string; messageId: number }
type MessageRow = {
  id: number; sender: Side; body: string; created_at: string; edited_at: string | null
  reply_to_id: number | null; quote_sender: Side | null; quote_body: string | null
}

const text = { type: 'string', minLength: 1, maxLength: 2000 } as const
const messageId = { type: 'integer', minimum: 1 } as const
const messageParams = s.object({ id: s.id, messageId }, ['id', 'messageId'])

// Shared with the managing copy, which checks requests the same way before forwarding them.
export const chatSchemas = {
  page: { params: s.idParams, querystring: s.object({ limit: { type: 'integer', minimum: 1, maximum: 10_000, default: 100 }, known: { type: 'string', pattern: '^[A-Za-z0-9_-]{0,64}$', default: '' } }) },
  send: { params: s.idParams, body: s.object({ clientRequestId: s.requestId, body: text, replyToId: { anyOf: [messageId, { type: 'null' }] } }, ['clientRequestId', 'body']) },
  edit: { params: messageParams, body: s.object({ body: text }, ['body']) },
  react: { params: messageParams, body: s.object({ emoji: { type: 'string', enum: CHAT_EMOJI }, on: { type: 'boolean' } }, ['emoji', 'on']) },
  remove: { params: messageParams },
  read: { params: s.idParams, body: s.object({ messageId }, ['messageId']) },
  typing: { params: s.idParams },
}

/** Chat isn't mentioned in the app, so people without it get the same answer as for an unknown address. */
export const chatNotFound = () => new HttpError(404, 'not_found', 'Not found.')

/**
 * An open chat asks for news every two seconds, so its requests would fill the log and
 * record when people talk. Only problems are logged.
 */
export const CHAT_LOG_LEVEL = 'warn'

const TYPING_MS = 6000
const QUOTE_LENGTH = 140
// Who is typing, and until when. Both sides are served by this one process, so memory is enough.
const typingUntil = new Map<string, number>()

/**
 * The conversations between this copy's members and the owner of the copy that manages it.
 * Mounted twice: `/api/chat` for a signed-in member, who reaches only their own conversation,
 * and `/admin/chat` on the private listener for the other copy's owner. Who sent a message
 * always comes from `side`, never from the request.
 */
export function chatRoutes(app: FastifyInstance, { db, side }: { db: DB; side: Side }) {
  const other: Side = side === 'member' ? 'manager' : 'member'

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
  const missingMessage = () => new HttpError(404, 'not_found', 'That message was not found.')

  /** The newest messages of a conversation, newest first. */
  const newest = (userId: string, limit: number): ChatMessage[] => {
    const rows = all<MessageRow>(db, `SELECT m.id, m.sender, m.body, m.created_at, m.edited_at, m.reply_to_id, q.sender AS quote_sender, q.body AS quote_body
      FROM chat_messages m LEFT JOIN chat_messages q ON q.id = m.reply_to_id AND q.user_id = m.user_id
      WHERE m.user_id = ? ORDER BY m.id DESC LIMIT ?`, userId, limit)
    const reactions = new Map<number, ChatMessage['reactions']>()
    if (rows.length) {
      for (const row of all<{ message_id: number; sender: Side; emoji: string }>(db, `SELECT r.message_id, r.sender, r.emoji FROM chat_reactions r JOIN chat_messages m ON m.id = r.message_id
        WHERE m.user_id = ? AND m.id >= ? ORDER BY r.rowid`, userId, rows[rows.length - 1].id)) {
        const list = reactions.get(row.message_id) ?? []
        const same = list.find(reaction => reaction.emoji === row.emoji)
        if (same) { same.count++; same.mine ||= row.sender === side }
        else list.push({ emoji: row.emoji, count: 1, mine: row.sender === side })
        reactions.set(row.message_id, list)
      }
    }
    return rows.map(row => ({
      id: row.id, mine: row.sender === side, body: row.body, createdAt: row.created_at, editedAt: row.edited_at,
      replyTo: row.reply_to_id === null ? null : { id: row.reply_to_id, mine: row.quote_sender === side, body: row.quote_body === null ? null : [...row.quote_body].slice(0, QUOTE_LENGTH).join('') },
      reactions: reactions.get(row.id) ?? [],
    }))
  }

  const readId = (userId: string, sender: Side) => get<{ last_read_id: number }>(db, 'SELECT last_read_id FROM chat_reads WHERE user_id = ? AND sender = ?', userId, sender)?.last_read_id ?? 0
  const markRead = (userId: string, id: number) => run(db, `INSERT INTO chat_reads (user_id, sender, last_read_id) VALUES (?, ?, ?)
    ON CONFLICT (user_id, sender) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`, userId, side, id)

  app.get('/threads', async (request): Promise<ChatThreads> => {
    const people = side === 'manager'
      ? all<{ id: string; email: string; display_name: string | null }>(db, "SELECT id, email, display_name FROM users WHERE role = 'member' ORDER BY created_at")
      : [{ id: request.user.id, email: '', display_name: null }]
    const threads = people.map((person): ChatThread => ({
      id: person.id,
      name: person.display_name || person.email || null,
      lastMessage: newest(person.id, 1)[0] ?? null,
      unread: get<{ count: number }>(db, 'SELECT COUNT(*) AS count FROM chat_messages WHERE user_id = ? AND sender = ? AND id > ?', person.id, other, readId(person.id, side))!.count,
    }))
    return { side, threads: threads.sort((a, b) => (b.lastMessage?.id ?? 0) - (a.lastMessage?.id ?? 0)) }
  })

  app.get('/threads/:id/messages', { schema: chatSchemas.page }, async (request: Req<unknown, { id: string }, { limit: number; known: string }>): Promise<ChatPage> => {
    const userId = memberOf(request, request.params.id)
    const { limit, known } = request.query
    const found = newest(userId, limit + 1)
    const messages = found.slice(0, limit).reverse()
    const hasEarlier = found.length > limit
    const version = createHash('sha256').update(JSON.stringify([messages, hasEarlier])).digest('base64url')
    return {
      version, messages: known === version ? null : messages, hasEarlier,
      readId: readId(userId, side), seenId: readId(userId, other), typing: (typingUntil.get(`${userId}:${other}`) ?? 0) > Date.now(),
    }
  })

  app.post('/threads/:id/messages', { schema: chatSchemas.send }, async (request: Req<{ clientRequestId: string; body: string; replyToId?: number | null }>, reply): Promise<ChatSent> => {
    const userId = memberOf(request, request.params.id)
    const { clientRequestId, replyToId = null } = request.body
    const body = request.body.body.trim()
    if (!body) throw new HttpError(400, 'empty_message', 'Write a message first.')
    return transaction(db, () => {
      const existing = get<{ id: number; body: string }>(db, 'SELECT id, body FROM chat_messages WHERE user_id = ? AND sender = ? AND client_request_id = ?', userId, side, clientRequestId)
      if (existing) {
        if (existing.body !== body) throw new HttpError(409, 'request_id_reused', 'This was already used for a different message.')
        return { id: existing.id }
      }
      // A message deleted while its reply was being written leaves an ordinary message.
      const answers = replyToId !== null && get(db, 'SELECT 1 FROM chat_messages WHERE id = ? AND user_id = ?', replyToId, userId) ? replyToId : null
      const id = Number(run(db, 'INSERT INTO chat_messages (user_id, sender, body, client_request_id, reply_to_id) VALUES (?, ?, ?, ?, ?)', userId, side, body, clientRequestId, answers).lastInsertRowid)
      markRead(userId, id)
      typingUntil.delete(`${userId}:${side}`)
      reply.status(201)
      return { id }
    })
  })

  app.patch('/threads/:id/messages/:messageId', { schema: chatSchemas.edit }, async (request: Req<{ body: string }, MessageParams>) => {
    const userId = memberOf(request, request.params.id)
    const body = request.body.body.trim()
    if (!body) throw new HttpError(400, 'empty_message', 'Write a message first.')
    const { changes } = run(db, 'UPDATE chat_messages SET edited_at = CASE WHEN body = ? THEN edited_at ELSE ? END, body = ? WHERE id = ? AND user_id = ? AND sender = ?', body, nowIso(), body, request.params.messageId, userId, side)
    if (!changes) throw missingMessage()
    return { ok: true }
  })

  app.put('/threads/:id/messages/:messageId/reactions', { schema: chatSchemas.react }, async (request: Req<{ emoji: string; on: boolean }, MessageParams>) => {
    const userId = memberOf(request, request.params.id)
    const { messageId } = request.params
    if (!get(db, 'SELECT 1 FROM chat_messages WHERE id = ? AND user_id = ?', messageId, userId)) throw missingMessage()
    if (request.body.on) run(db, 'INSERT OR IGNORE INTO chat_reactions (message_id, sender, emoji) VALUES (?, ?, ?)', messageId, side, request.body.emoji)
    else run(db, 'DELETE FROM chat_reactions WHERE message_id = ? AND sender = ? AND emoji = ?', messageId, side, request.body.emoji)
    return { ok: true }
  })

  app.delete('/threads/:id/messages/:messageId', { schema: chatSchemas.remove }, async (request: Req<unknown, MessageParams>) => {
    const { changes } = run(db, 'DELETE FROM chat_messages WHERE id = ? AND user_id = ? AND sender = ?', request.params.messageId, memberOf(request, request.params.id), side)
    if (!changes) throw missingMessage()
    return { ok: true }
  })

  app.post('/threads/:id/read', { schema: chatSchemas.read }, async (request: Req<{ messageId: number }>) => {
    const userId = memberOf(request, request.params.id)
    // Never further than the newest message, so later ones still count as new.
    const last = get<{ id: number | null }>(db, 'SELECT MAX(id) AS id FROM chat_messages WHERE user_id = ?', userId)?.id
    if (last) markRead(userId, Math.min(last, request.body.messageId))
    return { ok: true }
  })

  app.post('/threads/:id/typing', { schema: chatSchemas.typing }, async (request: Req) => {
    typingUntil.set(`${memberOf(request, request.params.id)}:${side}`, Date.now() + TYPING_MS)
    return { ok: true }
  })
}
