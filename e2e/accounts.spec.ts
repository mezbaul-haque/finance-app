import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yIssues, signIn, tag } from './helpers.ts'

test('a minimum balance and a restricted balance change what counts as spendable, in Settings and in Decide', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Settings', exact: true }).first().click()
  const accounts = page.getByRole('region', { name: 'Accounts' })

  const dbbl = tag('DBBL')
  await accounts.getByRole('button', { name: 'Add account' }).click()
  let dialog = page.getByRole('dialog', { name: 'New account' })
  await dialog.getByLabel('Name').fill(dbbl)
  await dialog.getByLabel('Opening balance (৳)').fill('179')
  await dialog.getByLabel('Minimum balance (৳)').fill('500')
  await expectNoSeriousA11yIssues(page)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(accounts.getByRole('button', { name: new RegExp(dbbl) })).toContainText('৳0.00 spendable')

  const points = tag('Points')
  await accounts.getByRole('button', { name: 'Add account' }).click()
  dialog = page.getByRole('dialog', { name: 'New account' })
  await dialog.getByLabel('Name').fill(points)
  await dialog.getByLabel('Type').selectOption({ label: 'Other' })
  await dialog.getByLabel('Opening balance (৳)').fill('900')
  await dialog.getByRole('switch', { name: 'Restricted balance' }).check()
  await dialog.getByLabel('Where can it be used?').fill('Online shops')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(accounts.getByRole('button', { name: new RegExp(points) })).toContainText('Restricted: ৳900.00 usable where accepted')

  await page.getByRole('link', { name: 'Decide', exact: true }).first().click()
  await page.getByLabel('Price (৳)').fill('100')
  await page.getByRole('button', { name: 'Check the impact' }).click()
  const notice = (text: RegExp) => page.getByRole('status').filter({ hasText: text })
  // Both device runs share one database, so amounts held back add up across runs.
  await expect(notice(/is held as minimum balances your banks require/)).toBeVisible()
  await expect(notice(/in restricted accounts isn’t counted/)).toBeVisible()
  await page.getByRole('checkbox', { name: new RegExp(points) }).check()
  await page.getByRole('button', { name: 'Check the impact' }).click()
  await expect(notice(/^৳900 from restricted accounts is counted/)).toBeVisible()
})
