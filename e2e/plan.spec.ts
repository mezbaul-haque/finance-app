import { expect, test } from '@playwright/test'
import { EMAIL, expectNoSeriousA11yIssues, mainNav, PASSWORD, signIn, tag } from './helpers.ts'

test('a recurring entry can be set up and marked paid', async ({ page }) => {
  await signIn(page)
  await mainNav(page).getByRole('link', { name: 'Plan' }).click()
  await page.getByRole('button', { name: 'Add recurring entry' }).click()
  const rule = page.getByRole('dialog', { name: 'New recurring entry' })
  await rule.getByLabel('Name').fill(tag('Internet'))
  await rule.getByLabel('Usual amount (৳)').fill('1200')
  await rule.getByLabel('Category').selectOption({ label: 'Mobile & internet' })
  await rule.getByRole('button', { name: 'Save' }).click()
  const due = page.getByRole('region', { name: 'Ready to review' }).getByRole('listitem').filter({ hasText: tag('Internet') })
  await expect(due).toBeVisible()
  await due.getByRole('button', { name: 'Paid' }).click()
  await expect(due).toHaveCount(0)
  await expectNoSeriousA11yIssues(page)
})

test('reminder settings are available', async ({ page }) => {
  await signIn(page)
  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Reminders and alerts' })).toBeVisible()
  await expect(page.getByRole('switch', { name: /All notifications/ })).toBeVisible()
  await expectNoSeriousA11yIssues(page)
})

test('Plan is translated to Bangla', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Change language to Bangla' }).click()
  await page.getByLabel('ইমেইল', { exact: true }).fill(EMAIL)
  await page.getByLabel('পাসওয়ার্ড', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'সাইন ইন', exact: true }).click()
  await page.getByRole('navigation', { name: 'প্রধান নেভিগেশন' }).filter({ visible: true }).getByRole('link', { name: 'পরিকল্পনা' }).click()
  await expect(page.getByRole('heading', { name: 'নিয়মিত লেনদেন', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'সেটিংস', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'স্মরণবার্তা ও সতর্কতা' })).toBeVisible()
})
