import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yIssues, mainNav, signIn, tag } from './helpers.ts'

test('a savings goal shows progress and the monthly amount, and opens in Decide', async ({ page }) => {
  await signIn(page)
  await mainNav(page).getByRole('link', { name: 'Plan' }).click()
  const goals = page.getByRole('region', { name: 'Saving for' })
  await goals.getByRole('button', { name: 'Add goal' }).click()

  const bike = tag('Bike')
  const dialog = page.getByRole('dialog', { name: 'New goal' })
  await dialog.getByLabel('What are you saving for?').fill(bike)
  await dialog.getByLabel('Target (৳)').fill('250000')
  const inAYear = await page.evaluate(() => {
    const date = new Date()
    date.setFullYear(date.getFullYear() + 1)
    return date.toISOString().slice(0, 10)
  })
  await dialog.getByLabel('Want it by').fill(inAYear)
  await dialog.getByLabel('Saved so far (৳)').fill('10000')
  await expectNoSeriousA11yIssues(page)
  await dialog.getByRole('button', { name: 'Save' }).click()

  const item = goals.getByRole('listitem').filter({ hasText: bike })
  await expect(item).toContainText('৳10,000.00 of ৳2,50,000.00')
  await expect(item.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4')
  await expect(item).toContainText(/Set aside ৳[\d,]+ a month to get there by/)

  await item.getByRole('button', { name: 'Check in Decide' }).click()
  await expect(page.getByRole('heading', { name: 'Should I buy it?' })).toBeVisible()
  await expect(page.getByLabel('What is it?')).toHaveValue(bike)
  await expect(page.getByLabel('Price (৳)')).toHaveValue('250000')
  await expect(page.getByLabel('Want it by')).toHaveValue(inAYear)

  await mainNav(page).getByRole('link', { name: 'Plan' }).click()
  await goals.getByRole('listitem').filter({ hasText: bike }).getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('dialog', { name: 'Edit goal' }).getByRole('button', { name: 'Mark as done' }).click()
  await expect(goals.getByRole('listitem').filter({ hasText: bike })).toContainText('Done')
  await expectNoSeriousA11yIssues(page)
})
