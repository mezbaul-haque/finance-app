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
  await owner.getByLabel('Message', { exact: true }).fill('Did you pay it?')
  await owner.getByRole('button', { name: 'Send' }).click()
  await expect(owner.getByRole('log').getByText('Did you pay it?')).toBeVisible()

  // From another screen: the first tap also goes home.
  await member.goto('/plan')
  await tapLogo(member, 10)
  await expect(member.getByRole('log').getByText('Did you pay it?')).toBeVisible()
  await member.getByLabel('Message', { exact: true }).fill(`Yes ${'x'.repeat(200)}`)
  await member.getByLabel('Message', { exact: true }).press('Enter')
  await expect(owner.getByRole('log').getByText('Yes xxx')).toBeVisible({ timeout: 10_000 })
  await expectNoSeriousA11yIssues(member)
  for (const page of [owner, member]) await expectNoSidewaysScroll(page)
  await owner.screenshot({ path: test.info().outputPath('chat-owner.png') })

  await owner.getByRole('log').getByRole('button', { name: 'Delete' }).click()
  await owner.getByRole('button', { name: 'Delete for both' }).click()
  await expect(owner.getByText('Did you pay it?')).toHaveCount(0)
  await expect(member.getByText('Did you pay it?')).toHaveCount(0, { timeout: 10_000 })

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
