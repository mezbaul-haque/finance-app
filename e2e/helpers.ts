import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

// Both device profiles share one test database, so labels carry the profile name.
export const tag = (label: string) => `${label}-${test.info().project.name}`
export const EMAIL = 'e2e@example.test'
export const PASSWORD = 'e2e-password-123'

export async function signIn(page: Page) {
  await page.goto('/')
  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByLabel('Amount in taka')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save expense' })).toBeEnabled()
}

export async function countTransactions(page: Page, search: string): Promise<number> {
  return page.evaluate(async q => {
    const response = await fetch(`/api/transactions?q=${encodeURIComponent(q)}&limit=200`)
    const body = await response.json() as { transactions: unknown[] }
    return body.transactions.length
  }, search)
}

export async function expectNoSeriousA11yIssues(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const serious = results.violations.filter(violation => violation.impact === 'serious' || violation.impact === 'critical')
  expect(serious.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`)).toEqual([])
}

/** The visible main navigation (sidebar on desktop, tab bar on phones). */
export const mainNav = (page: Page) => page.getByRole('navigation', { name: 'Main' }).filter({ visible: true })

/** Records a ৳150 Food expense from quick entry. */
export async function addFoodExpense(page: Page) {
  await page.getByLabel('Amount in taka').fill('150')
  await page.getByRole('button', { name: 'Food', exact: true }).click()
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(page.getByText('Saved ৳150.00 · Food')).toBeVisible()
}
