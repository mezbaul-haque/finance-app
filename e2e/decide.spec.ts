import { expect, test } from '@playwright/test'
import { EMAIL, expectNoSeriousA11yIssues, mainNav, PASSWORD, signIn, tag } from './helpers.ts'

test('a purchase check shows its impact and can be saved for later', async ({ page }) => {
  await signIn(page)
  await mainNav(page).getByRole('link', { name: 'Decide' }).click()
  await page.getByLabel('What is it?').fill(tag('Fridge'))
  await page.getByLabel('Price (৳)').fill('65000')
  await page.getByRole('button', { name: 'Check the impact' }).click()
  await expect(page.getByText('Shortfall against your buffer').or(page.getByText('Room above your buffer'))).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Gaps and assumptions' })).toBeVisible()
  await page.getByRole('button', { name: 'Save to revisit later' }).click()
  await expect(page.getByRole('region', { name: 'Saved purchases' })).toContainText(tag('Fridge'))
  await expectNoSeriousA11yIssues(page)
})

test('the savings buffer is set in Settings', async ({ page }) => {
  await signIn(page)
  await page.goto('/settings')
  await page.getByLabel('Buffer (৳)').fill('100000')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Buffer set to ৳1,00,000.00.')).toBeVisible()
  await expectNoSeriousA11yIssues(page)
})

test('Decide is translated to Bangla', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Change language to Bangla' }).click()
  await page.getByLabel('ইমেইল', { exact: true }).fill(EMAIL)
  await page.getByLabel('পাসওয়ার্ড', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'সাইন ইন', exact: true }).click()
  await page.getByRole('navigation', { name: 'প্রধান নেভিগেশন' }).filter({ visible: true }).getByRole('link', { name: 'কেনার সিদ্ধান্ত' }).click()
  await expect(page.getByRole('heading', { name: 'এটা কি কেনা উচিত?' })).toBeVisible()
})
