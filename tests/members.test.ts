import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { all, get, openDatabase, run } from '../server/db.ts'
import { buildAdminApp } from '../server/admin.ts'
import { loadConfig } from '../server/config.ts'
import type { Bootstrap, CreatedLink, LinkInfo, PeopleList } from '../src/lib/api-types.ts'
import { client, ORIGIN, PASSWORD, setup, signIn } from './helpers.ts'

// Copies with members: invitations, resets, removal, a member's own account, and
// managing one copy's members from another copy's owner account.

const MEMBER_PASSWORD = 'member password 123'
const tokenOf = (url: string) => url.split('#')[1]

async function withMembers() {
  const context = await setup({ config: { membersEnabled: true } })
  const owner = client(context.app, (await signIn(context.app)).cookie)
  return { ...context, owner }
}

type Ctx = Awaited<ReturnType<typeof withMembers>>

/** Invites someone as the owner and accepts the link; returns the member's client and id. */
async function join(ctx: Ctx, email = 'member@example.test') {
  const created = await ctx.owner<CreatedLink>('POST', '/api/admin/invites', { email, displayName: 'Mina' })
  assert.equal(created.status, 201)
  const accept = await ctx.app.inject({ method: 'POST', url: '/api/links/accept', headers: { origin: ORIGIN }, payload: { token: tokenOf(created.body.url), password: MEMBER_PASSWORD } })
  assert.equal(accept.statusCode, 200, accept.body)
  const cookie = String(accept.headers['set-cookie']).split(';')[0]
  return { member: client(ctx.app, cookie), memberId: (accept.json() as { user: { id: string } }).user.id, url: created.body.url }
}

const publicPost = (ctx: Ctx, url: string, payload: unknown) =>
  ctx.app.inject({ method: 'POST', url, headers: { origin: ORIGIN }, payload: payload as object })

test('with members off, none of the member features exist', async () => {
  const { app } = await setup()
  const owner = client(app, (await signIn(app)).cookie)
  for (const [method, url, payload] of [
    ['GET', '/api/admin/people'], ['POST', '/api/admin/invites', { email: 'x@example.test' }], ['GET', '/api/remote-admin/people'],
    ['POST', '/api/links/inspect', { token: 'a'.repeat(43) }], ['POST', '/api/links/accept', { token: 'a'.repeat(43), password: 'whatever12345' }],
    ['POST', '/api/account/delete', { password: PASSWORD }],
  ] as const) {
    assert.equal((await owner(method, url, payload)).status, 404, url)
  }
  // Without a session the link routes aren't public either.
  const anonymous = await app.inject({ method: 'POST', url: '/api/links/accept', headers: { origin: ORIGIN }, payload: { token: 'a'.repeat(43), password: 'whatever12345' } })
  assert.equal(anonymous.statusCode, 401)
  const boot = (await owner<Bootstrap>('GET', '/api/bootstrap')).body
  assert.equal(boot.peopleAdmin, null)
  assert.equal(boot.canDeleteAccount, false)
  assert.equal(boot.user.role, 'owner')
})

test('an invitation creates a member with their own fresh account, once', async () => {
  const ctx = await withMembers()
  const created = await ctx.owner<CreatedLink>('POST', '/api/admin/invites', { email: 'Member@Example.test', displayName: 'Mina' })
  assert.equal(created.status, 201)
  assert.match(created.body.url, new RegExp(`^${ORIGIN}/join#[A-Za-z0-9_-]{43}$`))
  assert.equal(created.body.link.email, 'member@example.test')
  const token = tokenOf(created.body.url)
  const stored = get<{ token_hash: string }>(ctx.db, 'SELECT token_hash FROM user_links')!
  assert.notEqual(stored.token_hash, token, 'only a hash of the token is stored')

  // The same email can't be invited twice while the first invitation is waiting.
  assert.equal((await ctx.owner('POST', '/api/admin/invites', { email: 'member@example.test' })).status, 409)
  assert.equal((await ctx.owner('POST', '/api/admin/invites', { email: 'owner@example.test' })).status, 409, 'not an existing account either')
  assert.equal((await ctx.owner('POST', '/api/admin/invites', { email: 'not an email' })).status, 400)

  const info = await publicPost(ctx, '/api/links/inspect', { token })
  assert.equal(info.statusCode, 200)
  assert.deepEqual({ ...(info.json() as LinkInfo), expiresAt: undefined }, { purpose: 'invite', email: 'member@example.test', displayName: 'Mina', expiresAt: undefined })

  assert.equal((await publicPost(ctx, '/api/links/accept', { token, password: 'short' })).statusCode, 400)
  const accepted = await publicPost(ctx, '/api/links/accept', { token, password: MEMBER_PASSWORD, displayName: 'Mina R' })
  assert.equal(accepted.statusCode, 200)
  assert.match(String(accepted.headers['set-cookie']), /HttpOnly; SameSite=Lax/)
  const member = client(ctx.app, String(accepted.headers['set-cookie']).split(';')[0])
  const boot = (await member<Bootstrap>('GET', '/api/bootstrap')).body
  assert.equal(boot.user.role, 'member')
  assert.equal(boot.user.displayName, 'Mina R')
  assert.equal(boot.peopleAdmin, null, 'members do not manage people')
  assert.equal(boot.canDeleteAccount, true)
  assert.deepEqual(boot.accounts.map(account => account.name), ['Cash'], 'a member starts with their own default account')
  assert.deepEqual(boot.recent, [])

  // The link works once.
  assert.equal((await publicPost(ctx, '/api/links/accept', { token, password: MEMBER_PASSWORD })).statusCode, 404)
  assert.equal((await publicPost(ctx, '/api/links/inspect', { token })).statusCode, 404)
  assert.equal((await signIn(ctx.app, 'member@example.test', MEMBER_PASSWORD)).response.statusCode, 200)
  assert.equal((await ctx.owner('POST', '/api/admin/invites', { email: 'member@example.test' })).status, 409, 'they have an account now')
})

test('expired and revoked links stop working', async () => {
  const ctx = await withMembers()
  const first = (await ctx.owner<CreatedLink>('POST', '/api/admin/invites', { email: 'late@example.test' })).body
  run(ctx.db, 'UPDATE user_links SET expires_at = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), first.link.id)
  assert.equal((await publicPost(ctx, '/api/links/accept', { token: tokenOf(first.url), password: MEMBER_PASSWORD })).statusCode, 404)
  assert.equal((await ctx.owner<PeopleList>('GET', '/api/admin/people')).body.links.length, 0, 'an expired link is no longer pending')

  const second = (await ctx.owner<CreatedLink>('POST', '/api/admin/invites', { email: 'late@example.test' })).body
  assert.equal((await ctx.owner<PeopleList>('GET', '/api/admin/people')).body.links.length, 1)
  assert.equal((await ctx.owner('DELETE', `/api/admin/links/${second.link.id}`)).status, 200)
  assert.equal((await ctx.owner('DELETE', `/api/admin/links/${second.link.id}`)).status, 404)
  assert.equal((await publicPost(ctx, '/api/links/accept', { token: tokenOf(second.url), password: MEMBER_PASSWORD })).statusCode, 404)
  assert.equal(get<{ count: number }>(ctx.db, "SELECT COUNT(*) AS count FROM users WHERE email = 'late@example.test'")!.count, 0)
})

test('only the owner manages people', async () => {
  const ctx = await withMembers()
  const { member, memberId } = await join(ctx)
  for (const [method, url, payload] of [
    ['GET', '/api/admin/people'], ['POST', '/api/admin/invites', { email: 'x@example.test' }],
    ['POST', `/api/admin/people/${memberId}/reset-link`, { password: MEMBER_PASSWORD }], ['POST', `/api/admin/people/${ctx.ownerId}/remove`, { password: MEMBER_PASSWORD }],
  ] as const) {
    assert.equal((await member(method, url, payload)).status, 403, url)
  }
  const people = (await ctx.owner<PeopleList>('GET', '/api/admin/people')).body.people
  assert.deepEqual(people.map(person => [person.email, person.role]), [['owner@example.test', 'owner'], ['member@example.test', 'member']])
  assert.ok(people[1].lastSeenAt, 'last seen comes from their sessions')
  assert.equal(JSON.stringify(people).includes('password'), false)
})

test("a reset link sets a new password, signs out the person's old sessions, and replaces older reset links", async () => {
  const ctx = await withMembers()
  const { member, memberId } = await join(ctx)
  assert.equal((await ctx.owner('POST', `/api/admin/people/${memberId}/reset-link`, { password: 'wrong password' })).status, 403)
  assert.equal((await ctx.owner('POST', `/api/admin/people/${memberId}/reset-link`, {})).status, 403, 'the owner password is required')
  const older = (await ctx.owner<CreatedLink>('POST', `/api/admin/people/${memberId}/reset-link`, { password: PASSWORD })).body
  const reset = (await ctx.owner<CreatedLink>('POST', `/api/admin/people/${memberId}/reset-link`, { password: PASSWORD })).body
  assert.equal(reset.link.purpose, 'reset')
  assert.equal((await publicPost(ctx, '/api/links/inspect', { token: tokenOf(older.url) })).statusCode, 404, 'a newer reset link replaces the older one')

  const accepted = await publicPost(ctx, '/api/links/accept', { token: tokenOf(reset.url), password: 'a brand new password' })
  assert.equal(accepted.statusCode, 200)
  assert.equal((await member('GET', '/api/session')).status, 401, 'old sessions are signed out')
  assert.equal((await signIn(ctx.app, 'member@example.test', MEMBER_PASSWORD)).response.statusCode, 401)
  assert.equal((await signIn(ctx.app, 'member@example.test', 'a brand new password')).response.statusCode, 200)
})

test("removing a member deletes every record they kept; the owner can't be removed", async () => {
  const ctx = await withMembers()
  const { member, memberId } = await join(ctx)
  const boot = (await member<Bootstrap>('GET', '/api/bootstrap')).body
  await member('POST', '/api/transactions', { clientRequestId: randomUUID(), kind: 'expense', amountPoisha: 100, occurredOn: boot.today, accountId: boot.accounts[0].id, categoryId: boot.categories.find(category => category.name === 'Food')!.id })

  assert.equal((await ctx.owner('POST', `/api/admin/people/${ctx.ownerId}/remove`, { password: PASSWORD })).status, 400)
  assert.equal((await ctx.owner('POST', `/api/admin/people/${memberId}/remove`, { password: 'wrong password' })).status, 403)
  assert.equal((await ctx.owner('POST', `/api/admin/people/${memberId}/remove`, { password: PASSWORD })).status, 200)
  const tables = all<{ name: string }>(ctx.db, "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%user_id%'").map(row => row.name)
  for (const table of tables) assert.equal(get<{ count: number }>(ctx.db, `SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, memberId)!.count, 0, table)
  assert.equal((await member('GET', '/api/session')).status, 401)
  assert.equal((await ctx.owner('POST', `/api/admin/people/${memberId}/remove`, { password: PASSWORD })).status, 404)
})

test("a member can delete their own account; the owner can't", async () => {
  const ctx = await withMembers()
  const { member, memberId } = await join(ctx)
  assert.equal((await ctx.owner('POST', '/api/account/delete', { password: PASSWORD })).status, 400)
  assert.equal((await member('POST', '/api/account/delete', { password: 'wrong password' })).status, 403)
  assert.equal((await member('POST', '/api/account/delete', { password: MEMBER_PASSWORD })).status, 200)
  assert.equal(get(ctx.db, 'SELECT 1 FROM users WHERE id = ?', memberId), undefined)
  assert.equal((await ctx.owner('GET', '/api/session')).status, 200, 'the owner is untouched')
})

test('changing your password keeps this session and signs out the others', async () => {
  const { app } = await setup()
  const here = client(app, (await signIn(app)).cookie)
  const elsewhere = client(app, (await signIn(app)).cookie)
  assert.equal((await here('POST', '/api/account/password', { currentPassword: 'wrong password', newPassword: 'another long password' })).status, 403)
  assert.equal((await here('POST', '/api/account/password', { currentPassword: PASSWORD, newPassword: 'short' })).status, 400)
  const response = await app.inject({ method: 'POST', url: '/api/account/password', headers: { cookie: (await signIn(app)).cookie, origin: ORIGIN }, payload: { currentPassword: PASSWORD, newPassword: 'another long password' } })
  assert.equal(response.statusCode, 200)
  const renewed = client(app, String(response.headers['set-cookie']).split(';')[0])
  assert.equal((await renewed('GET', '/api/session')).status, 200, 'this device stays signed in')
  assert.equal((await elsewhere('GET', '/api/session')).status, 401)
  assert.equal((await here('GET', '/api/session')).status, 401)
  assert.equal((await signIn(app, 'owner@example.test', 'another long password')).response.statusCode, 200)
})

test('link checks are throttled per address', async () => {
  const ctx = await withMembers()
  for (let attempt = 0; attempt < 20; attempt++) {
    assert.equal((await publicPost(ctx, '/api/links/inspect', { token: randomBytes(32).toString('base64url') })).statusCode, 404)
  }
  assert.equal((await publicPost(ctx, '/api/links/inspect', { token: randomBytes(32).toString('base64url') })).statusCode, 429)
})

test('users from before members existed are owners', async () => {
  const db = openDatabase(':memory:')
  run(db, "INSERT INTO users (id, email, password_hash) VALUES ('legacy', 'old@example.test', 'x')")
  assert.equal(get<{ role: string }>(db, "SELECT role FROM users WHERE id = 'legacy'")!.role, 'owner')
})

test('half-configured admin settings refuse to start', () => {
  const hash = 'a'.repeat(64)
  assert.throws(() => loadConfig({ FINANCE_ADMIN_PORT: '8792', FINANCE_ADMIN_TOKEN_SHA256: hash }), /FINANCE_MEMBERS=on/)
  assert.throws(() => loadConfig({ FINANCE_MEMBERS: 'on', FINANCE_ADMIN_PORT: '8792' }), /FINANCE_ADMIN_TOKEN_SHA256/)
  assert.throws(() => loadConfig({ FINANCE_MEMBERS: 'on', FINANCE_ADMIN_PORT: '8787', FINANCE_ADMIN_TOKEN_SHA256: hash }), /different from PORT/)
  assert.throws(() => loadConfig({ FINANCE_REMOTE_ADMIN_URL: 'http://127.0.0.1:8792' }), /FINANCE_REMOTE_ADMIN_TOKEN/)
  assert.throws(() => loadConfig({ FINANCE_REMOTE_ADMIN_URL: 'http://127.0.0.1:8792/admin', FINANCE_REMOTE_ADMIN_TOKEN: 'x'.repeat(43) }), /FINANCE_REMOTE_ADMIN_URL/)
  const config = loadConfig({ FINANCE_MEMBERS: 'on', FINANCE_ADMIN_PORT: '8792', FINANCE_ADMIN_TOKEN_SHA256: hash.toUpperCase() })
  assert.deepEqual(config.admin, { port: 8792, tokenSha256: hash })
  assert.equal(loadConfig({}).membersEnabled, false)
  assert.equal(loadConfig({}).admin, null)
  assert.equal(loadConfig({}).remoteAdmin, null)
})

// ---- One copy manages another's members ------------------------------------------

/**
 * A "porichoy" copy with members and its private admin listener, and a "mezbaul" copy
 * whose owner manages porichoy through it. `fetch` is wired to the listener in memory.
 */
async function twoCopies(options: { mezbaulToken?: string; unreachable?: boolean } = {}) {
  const token = randomBytes(32).toString('base64url')
  const porichoy = await setup({ config: { membersEnabled: true, admin: { port: 18792, tokenSha256: createHash('sha256').update(token).digest('hex') } } })
  const adminApp = buildAdminApp({ db: porichoy.db, config: porichoy.config })
  const fetchToAdmin = (async (input: string | URL | Request, init?: RequestInit) => {
    if (options.unreachable) throw new TypeError('fetch failed')
    const url = new URL(String(input))
    const response = await adminApp.inject({
      method: (init?.method ?? 'GET') as 'GET', url: url.pathname, headers: init?.headers as Record<string, string>,
      ...(init?.body ? { payload: String(init.body) } : {}),
    })
    return new Response(response.body, { status: response.statusCode, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const mezbaul = await setup({ config: { remoteAdmin: { url: 'http://127.0.0.1:18792', token: options.mezbaulToken ?? token } }, fetch: fetchToAdmin })
  return {
    token, porichoy, mezbaul, adminApp,
    porichoyOwner: client(porichoy.app, (await signIn(porichoy.app)).cookie),
    mezbaulOwner: client(mezbaul.app, (await signIn(mezbaul.app)).cookie),
  }
}

test('the admin listener needs the key and serves only the people operations', async () => {
  const { adminApp, token, porichoy } = await twoCopies()
  assert.equal((await adminApp.inject({ method: 'GET', url: '/admin/people' })).statusCode, 401)
  assert.equal((await adminApp.inject({ method: 'GET', url: '/admin/people', headers: { authorization: 'Bearer wrong' } })).statusCode, 401)
  assert.equal((await adminApp.inject({ method: 'GET', url: '/admin/people', headers: { authorization: token } })).statusCode, 401, 'Bearer prefix required')
  const ok = await adminApp.inject({ method: 'GET', url: '/admin/people', headers: { authorization: `Bearer ${token}` } })
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.headers['cache-control'], 'no-store')
  for (const url of ['/api/bootstrap', '/api/export', '/admin/export']) {
    assert.equal((await adminApp.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } })).statusCode, 404, url)
  }
  // The public app doesn't serve the admin paths.
  assert.equal((await porichoy.app.inject({ method: 'GET', url: '/admin/people', headers: { authorization: `Bearer ${token}` } })).statusCode, 404)
})

test("one copy's owner manages another copy's members, and both owners see the same people", async () => {
  const { porichoy, mezbaul, porichoyOwner, mezbaulOwner } = await twoCopies()
  assert.equal((await mezbaulOwner<Bootstrap>('GET', '/api/bootstrap')).body.peopleAdmin, '/api/remote-admin')
  assert.equal((await porichoyOwner<Bootstrap>('GET', '/api/bootstrap')).body.peopleAdmin, '/api/admin')

  const fromMezbaul = await mezbaulOwner<CreatedLink>('POST', '/api/remote-admin/invites', { email: 'friend@example.test', displayName: 'Friend' })
  assert.equal(fromMezbaul.status, 201)
  const fromPorichoy = await porichoyOwner<CreatedLink>('POST', '/api/admin/invites', { email: 'cousin@example.test' })
  const remoteList = (await mezbaulOwner<PeopleList>('GET', '/api/remote-admin/people')).body
  const localList = (await porichoyOwner<PeopleList>('GET', '/api/admin/people')).body
  assert.deepEqual(remoteList, localList)
  assert.deepEqual(remoteList.links.map(link => link.email).sort(), ['cousin@example.test', 'friend@example.test'])
  assert.equal((await mezbaulOwner('POST', '/api/remote-admin/invites', { email: 'cousin@example.test' })).status, 409, 'errors pass through')

  // The invitation from mezbaul joins porichoy, not mezbaul.
  const accept = await porichoy.app.inject({ method: 'POST', url: '/api/links/accept', headers: { origin: ORIGIN }, payload: { token: tokenOf(fromMezbaul.body.url), password: MEMBER_PASSWORD } })
  assert.equal(accept.statusCode, 200)
  assert.equal(get(mezbaul.db, "SELECT 1 FROM users WHERE email = 'friend@example.test'"), undefined)
  const friendId = (accept.json() as { user: { id: string } }).user.id

  // Resets and removals need mezbaul's owner password, and never send it on.
  assert.equal((await mezbaulOwner('POST', `/api/remote-admin/people/${friendId}/reset-link`, { password: 'wrong password' })).status, 403)
  const reset = await mezbaulOwner<CreatedLink>('POST', `/api/remote-admin/people/${friendId}/reset-link`, { password: PASSWORD })
  assert.equal(reset.status, 201)
  assert.equal(reset.body.link.purpose, 'reset')
  assert.equal((await mezbaulOwner('DELETE', `/api/remote-admin/links/${fromPorichoy.body.link.id}`)).status, 200)
  assert.equal((await mezbaulOwner('POST', `/api/remote-admin/people/${friendId}/remove`, { password: PASSWORD })).status, 200)
  assert.equal(get(porichoy.db, 'SELECT 1 FROM users WHERE id = ?', friendId), undefined)

  const log = all<{ action: string; source: string; target_email: string }>(porichoy.db, 'SELECT action, source, target_email FROM admin_actions ORDER BY at, rowid')
  assert.deepEqual(log.map(row => `${row.source}:${row.action}:${row.target_email}`), [
    'remote:invite:friend@example.test',
    'owner:invite:cousin@example.test',
    'self:join:friend@example.test',
    'remote:reset_link:friend@example.test',
    'remote:revoke_invite:cousin@example.test',
    'remote:remove_member:friend@example.test',
  ])
})

test("problems reaching the other copy are clear errors, never a sign-out", async () => {
  const wrongKey = await twoCopies({ mezbaulToken: randomBytes(32).toString('base64url') })
  const refused = await wrongKey.mezbaulOwner<{ error: string }>('GET', '/api/remote-admin/people')
  assert.equal(refused.status, 502)
  assert.equal(refused.body.error, 'remote_auth_failed')
  assert.equal((await wrongKey.mezbaulOwner('GET', '/api/session')).status, 200)

  const down = await twoCopies({ unreachable: true })
  const unreachable = await down.mezbaulOwner<{ error: string }>('GET', '/api/remote-admin/people')
  assert.equal(unreachable.status, 502)
  assert.equal(unreachable.body.error, 'remote_unreachable')
})
