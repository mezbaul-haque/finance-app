import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousA11yIssues, PASSWORD, signIn, tag } from './helpers.ts'

// Uses the two extra copies from scripts/e2e-members-server.ts, like members.spec.ts.
const PORICHOY = 'http://127.0.0.1:18789'
const MANAGER = 'http://127.0.0.1:18790'
const MEMBER_PASSWORD = 'member-password-123'

async function pageFor(browser: Browser, baseURL: string) {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use
  return (await browser.newContext({ baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch })).newPage()
}

async function tapLogo(page: Page, times: number) {
  const logo = page.getByRole('link', { name: 'finance', exact: true }).filter({ visible: true })
  for (let tap = 0; tap < times; tap++) await logo.click()
}

const expectNoSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

test('ten taps on the logo open a chat between the two copies', async ({ browser }) => {
  const owner = await pageFor(browser, MANAGER)
  await owner.goto('/')
  await owner.getByLabel('Email').fill('owner@manager.test')
  await owner.getByLabel('Password').fill(PASSWORD)
  await owner.getByRole('button', { name: 'Sign in' }).click()
  await expect(owner.getByLabel('Amount in taka')).toBeVisible()

  const name = tag('Chatter')
  const url = await owner.evaluate(async ({ email, displayName }) => {
    const response = await fetch('/api/remote-admin/invites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, displayName }) })
    return (await response.json() as { url: string }).url
  }, { email: `${name.toLowerCase()}@example.test`, displayName: name })
  const member = await pageFor(browser, PORICHOY)
  await member.goto('/')
  await member.evaluate(async ({ token, password }) => {
    await fetch('/api/links/accept', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, password }) })
  }, { token: url.split('#')[1], password: MEMBER_PASSWORD })
  await member.goto('/')
  await expect(member.getByLabel('Amount in taka')).toBeVisible()

  const entries = await owner.evaluate(() => history.length)
  await tapLogo(owner, 9)
  await expect(owner.getByLabel('Amount in taka')).toBeVisible()
  await owner.waitForTimeout(5100)
  await tapLogo(owner, 10)
  await expect(owner.getByRole('heading', { name: 'Messages' })).toBeVisible()
  await expect(owner).toHaveURL(`${MANAGER}/`)
  expect(await owner.evaluate(() => history.length), 'nothing added to the browser history').toBe(entries)
  await expectNoSeriousA11yIssues(owner)
  await owner.getByRole('button', { name }).click()
  const write = async (page: Page, text: string) => {
    await page.getByLabel('Message', { exact: true }).fill(text)
    await page.getByRole('button', { name: 'Send' }).click()
  }
  const bubble = (page: Page, text: string) => page.getByRole('log').getByRole('listitem').filter({ hasText: text })
  await write(owner, 'Did you pay it? https://example.test/bill.')
  await expect(bubble(owner, 'Did you pay it?')).toBeVisible()
  await expect(owner.getByRole('link', { name: 'https://example.test/bill', exact: true })).toBeVisible()

  // From another screen: the first tap also goes home.
  await member.goto('/plan')
  await tapLogo(member, 10)
  await expect(bubble(member, 'Did you pay it?')).toBeVisible()
  await expect(member.getByText('New', { exact: true })).toBeVisible()
  await expect(owner.getByText('Seen', { exact: true })).toBeVisible({ timeout: 10_000 })

  // The message box sits at the bottom of the screen.
  for (const page of [owner, member]) {
    const gap = await page.evaluate(() => window.innerHeight - document.querySelector('form textarea')!.getBoundingClientRect().bottom)
    expect(gap).toBeLessThan(70)
  }

  // A reply with a quote, while the other side sees typing.
  await bubble(member, 'Did you pay it?').getByRole('button', { name: 'Message options' }).click()
  await expectNoSeriousA11yIssues(member)
  await member.getByRole('dialog').getByRole('button', { name: 'Reply' }).click()
  await member.getByLabel('Message', { exact: true }).pressSequentially('Yes')
  await expect(owner.getByText('Typing…')).toBeAttached({ timeout: 5000 })
  await write(member, `Yes ${'x'.repeat(200)}`)
  await expect(bubble(owner, 'Yes xxx').getByRole('button', { name: /You Did you pay it/ })).toBeVisible({ timeout: 10_000 })

  // A reaction, then an edit that keeps the unfinished message.
  await bubble(owner, 'Yes xxx').getByRole('button', { name: 'Message options' }).click()
  await owner.getByRole('button', { name: 'React with 👍' }).click()
  await expect(bubble(member, 'Yes xxx').getByRole('button', { name: '👍 reaction' })).toBeVisible({ timeout: 10_000 })
  await member.getByLabel('Message', { exact: true }).fill('Unfinished')
  await bubble(member, 'Yes xxx').getByRole('button', { name: 'Message options' }).click()
  await member.getByRole('dialog').getByRole('button', { name: 'Edit' }).click()
  await expect(member.getByLabel('Message', { exact: true })).toHaveValue(/^Yes xxx/)
  await member.getByLabel('Message', { exact: true }).fill('Yes, paid today')
  await member.getByRole('button', { name: 'Save' }).click()
  await expect(bubble(owner, 'Yes, paid today')).toContainText('edited', { timeout: 10_000 })
  await expect(member.getByLabel('Message', { exact: true })).toHaveValue('Unfinished')
  await expectNoSeriousA11yIssues(member)
  for (const page of [owner, member]) await expectNoSidewaysScroll(page)
  await owner.screenshot({ path: test.info().outputPath('chat-owner.png') })
  await bubble(member, 'Yes, paid today').getByRole('button', { name: 'Message options' }).click()
  await member.screenshot({ path: test.info().outputPath('chat-menu.png') })
  await member.keyboard.press('Escape')

  // A message that couldn't be sent stays, and goes once on trying again.
  await member.route('**/messages', route => route.request().method() === 'POST' ? route.abort() : route.continue())
  await write(member, 'Kept')
  await expect(member.getByText('Not sent.')).toBeVisible()
  await member.unroute('**/messages')
  await member.getByRole('button', { name: 'Try again' }).click()
  await expect(bubble(owner, 'Kept')).toHaveCount(1, { timeout: 10_000 })

  // A long conversation opens at the end, and keeps its place while you read further up.
  await member.evaluate(async () => {
    const { threads } = await (await fetch('/api/chat/threads')).json() as { threads: { id: string }[] }
    for (let n = 1; n <= 110; n++) await fetch(`/api/chat/threads/${threads[0].id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientRequestId: crypto.randomUUID(), body: `Line ${n}.` }) })
  })
  const log = owner.getByRole('log')
  await expect(log.getByText('Line 110.')).toBeInViewport({ timeout: 10_000 })
  await log.evaluate(view => { view.scrollTop = 0 })
  await owner.getByRole('button', { name: 'Show earlier' }).click()
  await expect(log.getByText('Did you pay it?').first()).toBeAttached()
  await expect(log.getByText('Line 110.')).not.toBeInViewport()
  await write(member, 'Newest')
  await owner.getByRole('button', { name: 'New messages' }).click()
  await expect(log.getByText('Newest')).toBeInViewport()

  await log.evaluate(view => { view.scrollTop = 0 })
  await bubble(owner, 'Did you pay it? https').first().getByRole('button', { name: 'Message options' }).click()
  await owner.getByRole('button', { name: 'Delete', exact: true }).click()
  await owner.getByRole('button', { name: 'Delete for both' }).click()
  await expect(log.getByText('Did you pay it?')).toHaveCount(0)
  await expect(log.getByText('Original message was deleted')).toBeAttached()
  await owner.getByRole('button', { name: 'Back' }).click()
  await expect(owner.getByRole('button', { name })).toContainText('Newest')
  await owner.getByRole('button', { name }).click()
  if (test.info().project.name === 'phone') await owner.getByRole('button', { name: 'Back' }).click()

  // The Add tab has the address chat was opened over; it still closes chat. So does a reload.
  await owner.getByRole('link', { name: 'Add', exact: true }).filter({ visible: true }).click()
  await expect(owner.getByLabel('Amount in taka')).toBeVisible()
  await member.reload()
  await expect(member.getByLabel('Amount in taka')).toBeVisible()
  await member.goto('/chat')
  await expect(member.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  for (const page of [owner, member]) await page.context().close()
})

test('a copy without chat shows "Page not found"', async ({ page }) => {
  await signIn(page)
  await tapLogo(page, 10)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
})
