import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yIssues, signIn } from './helpers.ts'

test('Home shows a sourced tip that can be hidden, and Bangla marks its translation', async ({ page }) => {
  await signIn(page)
  const tip = page.getByRole('region', { name: 'Tip' })
  await expect(tip.getByRole('blockquote')).toBeVisible()
  const source = tip.getByRole('link')
  await expect(source).toHaveAttribute('href', /^https:\/\//)
  await expect(source).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(tip).toContainText('not advice for your situation')
  await expectNoSeriousA11yIssues(page)

  const first = await tip.getByRole('blockquote').textContent()
  await tip.getByRole('button', { name: 'Hide this tip' }).click()
  await page.reload()
  if (await tip.count()) await expect(tip.getByRole('blockquote')).not.toHaveText(first ?? '')

  await page.getByRole('button', { name: 'Change language to Bangla' }).click()
  const tipBn = page.getByRole('region', { name: 'টিপস' })
  await expect(tipBn).toContainText('ইংরেজি থেকে অনূদিত')
  await tipBn.getByText('মূল লেখা').click()
  await expect(tipBn.locator('p[lang="en"]')).toBeVisible()
  await page.getByRole('button', { name: 'ইংরেজি ভাষা বেছে নিন' }).click()
})
