import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { all, get } from '../server/db.ts'
import { createUser } from '../server/auth.ts'
import type { ChatPage, ChatSent, ChatThreads } from '../src/lib/api-types.ts'
import { client, PASSWORD, setup, signIn, twoCopies } from './helpers.ts'

// Chat between porichoy's members and mezbaul's owner. Messages live in porichoy's database.

async function withChat() {
  const copies = await twoCopies()
  const join = async (email: string, displayName: string) => {
    const id = await createUser(copies.porichoy.db, { email, password: PASSWORD, displayName, role: 'member' })
    return { id, call: client(copies.porichoy.app, (await signIn(copies.porichoy.app, email)).cookie) }
  }
  return { ...copies, mina: await join('mina@example.test', 'Mina'), rafi: await join('rafi@example.test', 'Rafi') }
}

const messages = (id: string) => `/api/chat/threads/${id}/messages`
const say = (body: string) => ({ clientRequestId: randomUUID(), body })

test('the owner of one copy and a member of the other exchange messages', async () => {
  const { mina, mezbaulOwner, mezbaul, porichoy } = await withChat()
  const before = (await mezbaulOwner<ChatThreads>('GET', '/api/chat/threads')).body
  assert.equal(before.side, 'manager')
  assert.deepEqual(before.threads.map(thread => thread.name).sort(), ['Mina', 'Rafi'])

  assert.equal((await mezbaulOwner('POST', messages(mina.id), say('  কেমন আছেন?  '))).status, 201)
  assert.equal((await mina.call('POST', messages(mina.id), say('Fine'))).status, 201)
  const theirs = (await mina.call<ChatPage>('GET', messages(mina.id))).body
  assert.deepEqual(theirs.messages!.map(message => [message.body, message.mine]), [['কেমন আছেন?', false], ['Fine', true]])
  const ours = (await mezbaulOwner<ChatPage>('GET', messages(mina.id))).body
  assert.deepEqual(ours.messages!.map(message => message.mine), [true, false])

  const after = (await mezbaulOwner<ChatThreads>('GET', '/api/chat/threads')).body
  assert.equal(after.threads[0].name, 'Mina', 'the latest conversation comes first')
  assert.equal(after.threads[0].lastMessage?.body, 'Fine')
  assert.equal(all(porichoy.db, 'SELECT id FROM chat_messages').length, 2)
  assert.equal(all(mezbaul.db, 'SELECT id FROM chat_messages').length, 0)
  assert.equal(all(porichoy.db, 'SELECT id FROM admin_actions').length, 0, 'messages are not logged')
  assert.ok(!JSON.stringify((await mina.call('GET', '/api/export')).body).includes('Fine'), 'the export leaves chat out')
})

test('the newest messages load first, and earlier ones on request', async () => {
  const { mina, mezbaulOwner } = await withChat()
  for (const body of ['one', 'two', 'three']) await mina.call('POST', messages(mina.id), say(body))
  const newest = (await mezbaulOwner<ChatPage>('GET', `${messages(mina.id)}?limit=2`)).body
  assert.deepEqual([newest.messages!.map(message => message.body), newest.hasEarlier], [['two', 'three'], true])
  const every = (await mezbaulOwner<ChatPage>('GET', `${messages(mina.id)}?limit=3`)).body
  assert.deepEqual([every.messages!.length, every.hasEarlier], [3, false])
})

test('a retried message is stored once, and empty or overlong ones are refused', async () => {
  const { mina, mezbaulOwner } = await withChat()
  for (const call of [mina.call, mezbaulOwner]) {
    const payload = say('Once')
    const first = await call<ChatSent>('POST', messages(mina.id), payload)
    const retry = await call<ChatSent>('POST', messages(mina.id), payload)
    assert.deepEqual([first.status, retry.status, retry.body.id], [201, 200, first.body.id])
    assert.equal((await call('POST', messages(mina.id), { ...payload, body: 'Other' })).status, 409)
    assert.equal((await call('POST', messages(mina.id), say('   '))).status, 400)
    assert.equal((await call('POST', messages(mina.id), say('x'.repeat(2001)))).status, 400)
    assert.equal((await call('POST', messages(mina.id), say('আ'.repeat(2000)))).status, 201)
  }
})

test("a member can't reach another member's conversation", async () => {
  const { mina, rafi } = await withChat()
  const sent = (await mina.call<ChatSent>('POST', messages(mina.id), say('Private'))).body
  assert.deepEqual((await rafi.call<ChatThreads>('GET', '/api/chat/threads')).body, { side: 'member', threads: [{ id: rafi.id, name: null, lastMessage: null, unread: 0 }] })
  assert.equal((await rafi.call('GET', messages(mina.id))).status, 404)
  assert.equal((await rafi.call('POST', messages(mina.id), say('Hi'))).status, 404)
  assert.equal((await rafi.call('DELETE', `${messages(mina.id)}/${sent.id}`)).status, 404)
  assert.equal((await rafi.call('DELETE', `${messages(rafi.id)}/${sent.id}`)).status, 404)
  assert.equal((await mina.call<ChatPage>('GET', messages(mina.id))).body.messages!.length, 1)
})

test('each side deletes only its own messages, for both', async () => {
  const { mina, mezbaulOwner } = await withChat()
  const fromMina = (await mina.call<ChatSent>('POST', messages(mina.id), say('From Mina'))).body
  const fromOwner = (await mezbaulOwner<ChatSent>('POST', messages(mina.id), say('From the owner'))).body
  assert.equal((await mina.call('DELETE', `${messages(mina.id)}/${fromOwner.id}`)).status, 404)
  assert.equal((await mezbaulOwner('DELETE', `${messages(mina.id)}/${fromMina.id}`)).status, 404)
  assert.equal((await mina.call('DELETE', `${messages(mina.id)}/${fromMina.id}`)).status, 200)
  assert.equal((await mezbaulOwner('DELETE', `${messages(mina.id)}/${fromOwner.id}`)).status, 200)
  assert.equal((await mezbaulOwner<ChatPage>('GET', messages(mina.id))).body.messages!.length, 0)
})

test('chat looks like an unknown address to everyone else', async () => {
  const { porichoyOwner, adminApp, porichoy } = await withChat()
  const single = await setup()
  const singleOwner = client(single.app, (await signIn(single.app)).cookie)
  for (const call of [porichoyOwner, singleOwner]) {
    const chat = await call('GET', '/api/chat/threads')
    assert.deepEqual(chat, await call('GET', '/api/no-such-address'))
    assert.equal(chat.status, 404)
  }
  assert.equal((await porichoy.app.inject({ method: 'GET', url: '/api/chat/threads' })).statusCode, 401, 'signed out')
  assert.equal((await adminApp.inject({ method: 'GET', url: '/admin/chat/threads' })).statusCode, 401, 'no admin key')
})

test("porichoy's owner isn't someone to message, and removing a member removes their messages", async () => {
  const { porichoy, mina, mezbaulOwner } = await withChat()
  const ownerId = get<{ id: string }>(porichoy.db, "SELECT id FROM users WHERE role = 'owner'")!.id
  assert.equal((await mezbaulOwner('POST', messages(ownerId), say('Hi'))).status, 404)
  await mina.call('POST', messages(mina.id), say('Bye'))
  assert.equal((await mezbaulOwner('POST', `/api/remote-admin/people/${mina.id}/remove`, { password: PASSWORD })).status, 200)
  assert.equal(all(porichoy.db, 'SELECT id FROM chat_messages').length, 0)
})

test('an unreachable copy or a refused key is an error, not a sign-out', async () => {
  const down = await twoCopies({ unreachable: true })
  assert.equal((await down.mezbaulOwner('GET', '/api/chat/threads')).status, 502)
  const refused = await twoCopies({ mezbaulToken: randomBytes(32).toString('base64url') })
  assert.equal((await refused.mezbaulOwner('GET', '/api/chat/threads')).status, 502)
})

test('replies quote their message, and survive its deletion', async () => {
  const { mina, rafi, mezbaulOwner } = await withChat()
  const asked = (await mina.call<ChatSent>('POST', messages(mina.id), say('Did it arrive?'))).body
  await mezbaulOwner('POST', messages(mina.id), { ...say('Yes'), replyToId: asked.id })
  const read = async () => (await mina.call<ChatPage>('GET', messages(mina.id))).body.messages!
  assert.deepEqual((await read())[1].replyTo, { id: asked.id, mine: true, body: 'Did it arrive?' })
  await mina.call('DELETE', `${messages(mina.id)}/${asked.id}`)
  assert.deepEqual((await read())[0].replyTo, { id: asked.id, mine: false, body: null })
  // Another conversation's message can't be quoted.
  const secret = (await mina.call<ChatSent>('POST', messages(mina.id), say('Secret'))).body
  await rafi.call('POST', messages(rafi.id), { ...say('Guess'), replyToId: secret.id })
  assert.equal((await rafi.call<ChatPage>('GET', messages(rafi.id))).body.messages![0].replyTo, null)
})

test('each side edits only its own messages, and both can react', async () => {
  const { mina, rafi, mezbaulOwner } = await withChat()
  const { id } = (await mina.call<ChatSent>('POST', messages(mina.id), say('Helo'))).body
  const one = `${messages(mina.id)}/${id}`
  assert.equal((await mezbaulOwner('PATCH', one, { body: 'Changed' })).status, 404)
  assert.equal((await rafi.call('PATCH', one, { body: 'Changed' })).status, 404)
  assert.equal((await mina.call('PATCH', one, { body: '  ' })).status, 400)
  assert.equal((await mina.call('PATCH', one, { body: 'Hello' })).status, 200)
  for (const call of [mina.call, mezbaulOwner, mezbaulOwner]) assert.equal((await call('PUT', `${one}/reactions`, { emoji: '👍', on: true })).status, 200)
  assert.equal((await rafi.call('PUT', `${one}/reactions`, { emoji: '👍', on: true })).status, 404)
  assert.equal((await mina.call('PUT', `${one}/reactions`, { emoji: 'hello', on: true })).status, 400)
  const [shown] = (await mina.call<ChatPage>('GET', messages(mina.id))).body.messages!
  assert.equal(shown.body, 'Hello')
  assert.ok(shown.editedAt)
  assert.deepEqual(shown.reactions, [{ emoji: '👍', count: 2, mine: true }])
  await mina.call('PUT', `${one}/reactions`, { emoji: '👍', on: false })
  assert.deepEqual((await mina.call<ChatPage>('GET', messages(mina.id))).body.messages![0].reactions, [{ emoji: '👍', count: 1, mine: false }])
})

test('unread, seen and typing reach the other side, and unchanged messages are not sent again', async () => {
  const { mina, mezbaulOwner } = await withChat()
  await mina.call('POST', messages(mina.id), say('One'))
  const { id } = (await mina.call<ChatSent>('POST', messages(mina.id), say('Two'))).body
  const unread = async () => (await mezbaulOwner<ChatThreads>('GET', '/api/chat/threads')).body.threads[0].unread
  assert.equal(await unread(), 2)
  const first = (await mina.call<ChatPage>('GET', messages(mina.id))).body
  assert.deepEqual([first.readId, first.seenId, first.typing], [id, 0, false])

  await mezbaulOwner('POST', `/api/chat/threads/${mina.id}/read`, { messageId: id + 1000 })
  await mezbaulOwner('POST', `/api/chat/threads/${mina.id}/typing`)
  assert.equal(await unread(), 0)
  const again = (await mina.call<ChatPage>('GET', `${messages(mina.id)}?known=${first.version}`)).body
  assert.deepEqual([again.messages, again.seenId, again.typing], [null, id, true])
  await mezbaulOwner('POST', messages(mina.id), say('Three'))
  const after = (await mina.call<ChatPage>('GET', `${messages(mina.id)}?known=${first.version}`)).body
  assert.deepEqual([after.messages!.length, after.typing], [3, false])
})
