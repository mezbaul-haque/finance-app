import { expect, test } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousA11yIssues, PASSWORD, signIn as signInMain } from './helpers.ts'

// Two extra copies from scripts/e2e-members-server.ts: "porichoy" has members, and
// "manager" manages porichoy's members from its owner account. Cookies on 127.0.0.1
// ignore the port, so every copy gets its own browser context.
const PORICHOY = 'http://127.0.0.1:18789'
const MANAGER = 'http://127.0.0.1:18790'
const MEMBER_PASSWORD = 'member-password-123'

/** A context with this project's device settings, for one copy. */
async function contextFor(browser: Browser, baseURL: string) {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = test.info().project.use
  return browser.newContext({ baseURL, viewport, userAgent, deviceScaleFactor, isMobile, hasTouch })
}

async function signInOwner(page: Page, email: string) {
  await page.goto('/')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByLabel('Amount in taka')).toBeVisible()
}

async function openPeople(page: Page) {
  await page.goto('/settings')
  const people = page.getByRole('region', { name: 'People' })
  await expect(people.getByRole('heading', { name: 'People with accounts' })).toBeVisible()
  return people
}

/** Creates an invitation from a People panel and returns the link shown once. */
async function invite(page: Page, email: string, name?: string) {
  const people = await openPeople(page)
  await people.getByLabel('Their email').fill(email)
  if (name) await people.getByLabel('Their name (optional)').fill(name)
  await people.getByRole('button', { name: 'Create invitation link' }).click()
  const dialog = page.getByRole('dialog', { name: 'Invitation link' })
  const url = await dialog.getByLabel('Link').inputValue()
  await expectNoSeriousA11yIssues(page)
  await dialog.getByRole('button', { name: 'Done' }).click()
  return url
}

async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
}

test('invite from the managing copy, join the other copy with your own account, then reset, revoke and remove', async ({ browser }) => {
  const run = test.info().project.name
  const friend = `friend-${run}@example.test`
  const cousin = `cousin-${run}@example.test`
  const manager = await (await contextFor(browser, MANAGER)).newPage()
  const owner = await (await contextFor(browser, PORICHOY)).newPage()
  const member = await (await contextFor(browser, PORICHOY)).newPage()

  // The manager's owner invites someone to porichoy.
  await signInOwner(manager, 'owner@manager.test')
  await expect((await openPeople(manager)).getByText('You see their names and emails, never their records.')).toBeVisible()
  const link = await invite(manager, friend, 'Friend')
  expect(link).toMatch(new RegExp(`^${PORICHOY}/join#[A-Za-z0-9_-]{43}$`))

  // They open the link on porichoy. The token leaves the address bar at once.
  await member.goto(link)
  await expect(member.getByRole('heading', { name: 'Set up your account' })).toBeVisible()
  expect(new URL(member.url()).hash).toBe('')
  await expect(member.getByText(friend)).toBeVisible()
  await expect(member.getByText('The person who runs this server can technically read your records.')).toBeVisible()
  await expect(member.getByLabel('Your name (optional)')).toHaveValue('Friend')
  await expectNoSeriousA11yIssues(member)
  await member.getByLabel('New password').fill(MEMBER_PASSWORD)
  await member.getByLabel('Repeat password').fill('something else')
  await member.getByRole('button', { name: 'Create account' }).click()
  await expect(member.getByText('The passwords don’t match.')).toBeVisible()
  await member.getByLabel('Repeat password').fill(MEMBER_PASSWORD)
  await member.getByRole('button', { name: 'Create account' }).click()
  await expect(member.getByLabel('Amount in taka')).toBeVisible()
  await member.getByLabel('Amount in taka').fill('150')
  await member.getByRole('button', { name: 'Food', exact: true }).click()
  await member.getByRole('button', { name: 'Save expense' }).click()
  await expect(member.getByText('Saved ৳150.00 · Food')).toBeVisible()

  // A member has no People panel, and can delete their own account.
  await member.goto('/settings')
  await expect(member.getByRole('button', { name: 'Delete my account' })).toBeVisible()
  await expect(member.getByRole('region', { name: 'People' })).toHaveCount(0)

  // The link worked once.
  const again = await (await contextFor(browser, PORICHOY)).newPage()
  await again.goto(link)
  await expect(again.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible()

  // Porichoy's own owner sees the same people, invites someone too, and none of the member's records.
  await signInOwner(owner, 'owner@porichoy.test')
  expect(await owner.evaluate(async () => (await (await fetch('/api/bootstrap')).json() as { recent: unknown[] }).recent.length)).toBe(0)
  const ownerPeople = await openPeople(owner)
  await expect(ownerPeople.getByText(friend)).toBeVisible()
  await invite(owner, cousin)
  await owner.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(owner)

  // Back on the manager: both invitations' people show up, from either side.
  const people = await openPeople(manager)
  await expect(people.getByText(cousin)).toBeVisible()

  // A reset link needs the manager's password, and signs the member out elsewhere.
  await people.getByRole('button', { name: `Reset link for ${friend}` }).click()
  const confirm = manager.getByRole('dialog', { name: 'Make a password reset link' })
  await confirm.getByLabel('Your password').fill('wrong password')
  await confirm.getByRole('button', { name: 'Make reset link' }).click()
  await expect(confirm.getByText('That password isn’t right.')).toBeVisible()
  await confirm.getByLabel('Your password').fill(PASSWORD)
  await confirm.getByRole('button', { name: 'Make reset link' }).click()
  const resetDialog = manager.getByRole('dialog', { name: 'Password reset link' })
  const resetUrl = await resetDialog.getByLabel('Link').inputValue()
  await resetDialog.getByRole('button', { name: 'Done' }).click()

  const resetting = await (await contextFor(browser, PORICHOY)).newPage()
  await resetting.goto(resetUrl)
  await expect(resetting.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()
  await resetting.setViewportSize({ width: 320, height: 640 })
  await expectNoSidewaysScroll(resetting)
  await resetting.getByLabel('New password').fill('a-new-member-password')
  await resetting.getByLabel('Repeat password').fill('a-new-member-password')
  await resetting.getByRole('button', { name: 'Save new password' }).click()
  await expect(resetting.getByLabel('Amount in taka')).toBeVisible()
  await member.reload()
  await expect(member.getByRole('button', { name: 'Sign in' })).toBeVisible()

  // Revoke the waiting invitation, then remove the member with everything they kept.
  await people.getByRole('button', { name: `Revoke link for ${cousin}` }).click()
  await expect(people.getByText('The link no longer works.')).toBeVisible()
  await people.getByRole('button', { name: `Remove ${friend}` }).click()
  const removal = manager.getByRole('dialog', { name: 'Remove this person?' })
  await removal.getByLabel('Type their email to confirm').fill('someone else')
  await removal.getByLabel('Your password').fill(PASSWORD)
  await removal.getByRole('button', { name: 'Remove and delete records' }).click()
  await expect(removal.getByText('Type their email exactly to confirm.')).toBeVisible()
  await removal.getByLabel('Type their email to confirm').fill(friend)
  await removal.getByRole('button', { name: 'Remove and delete records' }).click()
  await expect(people.getByText('Removed, with all of their records.')).toBeVisible()
  await expect(people.getByText(friend)).toHaveCount(0)
  await resetting.reload()
  await expect(resetting.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('a copy without members has no People panel and no way to join', async ({ page }) => {
  await signInMain(page)
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'People' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Delete my account' })).toHaveCount(0)
  await page.goto(`/join#${'a'.repeat(43)}`)
  await expect(page.getByRole('heading', { name: 'This link doesn’t work' })).toBeVisible()
})

test('changing your password keeps you signed in here', async ({ browser }) => {
  // On the manager copy, so the main test account's password stays as the other tests expect.
  const page = await (await contextFor(browser, MANAGER)).newPage()
  await signInOwner(page, 'owner@manager.test')
  await page.goto('/settings')
  const account = page.getByRole('region', { name: 'Your account' })
  const next = `${PASSWORD}-${test.info().project.name}`
  await account.getByLabel('Current password').fill(PASSWORD)
  await account.getByLabel('New password', { exact: true }).fill(next)
  await account.getByLabel('Repeat new password').fill(next)
  await account.getByRole('button', { name: 'Change password' }).click()
  await expect(account.getByText('Password changed. Your other devices are signed out.')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('region', { name: 'Your account' })).toBeVisible()
  // Put it back for the next device profile.
  await account.getByLabel('Current password').fill(next)
  await account.getByLabel('New password', { exact: true }).fill(PASSWORD)
  await account.getByLabel('Repeat new password').fill(PASSWORD)
  await account.getByRole('button', { name: 'Change password' }).click()
  await expect(account.getByText('Password changed. Your other devices are signed out.')).toBeVisible()
})
