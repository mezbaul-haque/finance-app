import { expect, test } from '@playwright/test'
import { mainNav, signIn } from './helpers.ts'

// An app left open across an update asks for screen files that no longer exist.
// The service worker would answer from its cache, so it's off here.
test.use({ serviceWorkers: 'block' })

const INSIGHTS = /\/assets\/Insights-[^/]+\.js$/

test('a page opened before an update reloads itself when a screen file is gone', async ({ page }) => {
  await signIn(page)
  let missing = 0
  await page.route(INSIGHTS, route => (missing++ === 0 ? route.fulfill({ status: 404, body: 'Not found' }) : route.continue()))
  await mainNav(page).getByRole('link', { name: 'Insights' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Insights' })).toBeVisible()
  expect(missing).toBeGreaterThan(1)
})

test('if reloading doesn’t help, there’s a message and a button instead of a blank page', async ({ page }) => {
  await signIn(page)
  await page.route(INSIGHTS, route => route.fulfill({ status: 404, body: 'Not found' }))
  await mainNav(page).getByRole('link', { name: 'Insights' }).click()
  await expect(page.getByRole('heading', { name: 'This screen couldn’t load' })).toBeVisible()
  await page.unroute(INSIGHTS)
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect(page.getByRole('heading', { name: 'This screen couldn’t load' })).toBeHidden()
  await expect(mainNav(page)).toBeVisible()
})
