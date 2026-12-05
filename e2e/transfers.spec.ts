import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yIssues, mainNav, signIn, tag } from './helpers.ts'

test('moving money between accounts changes both balances and can be found and edited in Activity', async ({ page }) => {
  await signIn(page)
  const bank = tag('Bank')
  const note = tag('ATM')
  const created = await page.evaluate(async name => {
    const response = await fetch('/api/accounts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, kind: 'bank', openingBalancePoisha: 100_000 }) })
    return response.status
  }, bank)
  expect(created).toBe(201)
  await page.reload()

  const spent = page.locator('#month-title').locator('xpath=ancestor::section[1]').locator('dd').first()
  const spentBefore = await spent.textContent()

  await page.getByRole('radio', { name: 'Transfer' }).click()
  await expect(page.getByRole('button', { name: 'Food', exact: true })).toHaveCount(0)
  await page.getByLabel('Amount in taka').fill('300')
  await page.getByLabel('From account').selectOption({ label: bank })
  await page.getByLabel('To account').selectOption({ label: 'Cash' })
  await page.getByLabel('Note').fill(note)
  await expectNoSeriousA11yIssues(page)
  await page.getByRole('button', { name: 'Save transfer' }).click()
  await expect(page.getByText(`Moved ৳300.00 · ${bank} → Cash`)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Recent' }).getByText(`${bank} → Cash`)).toBeVisible()
  await expect(spent).toHaveText(spentBefore ?? '', { useInnerText: true })

  await mainNav(page).getByRole('link', { name: 'Activity' }).click()
  await page.getByLabel('Type').selectOption({ label: 'Transfers' })
  await page.getByLabel('Search note').fill(note)
  await page.getByRole('button', { name: new RegExp(`${bank} → Cash`) }).click()
  const editor = page.getByRole('dialog', { name: 'Edit transfer' })
  await editor.getByLabel('Amount (৳)').fill('200')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(editor).toBeHidden()
  await expect(page.getByRole('button', { name: new RegExp(`${bank} → Cash`) })).toContainText('৳200.00')

  await page.getByRole('link', { name: 'Settings', exact: true }).first().click()
  await expect(page.getByRole('button', { name: new RegExp(bank) })).toContainText('৳800.00')
})
