import { expect, test } from '@playwright/test'
import { addDays, todayIn } from '../src/lib/dates.ts'
import { expectNoSeriousA11yIssues, mainNav, signIn, tag } from './helpers.ts'

test('a credit card shows what is owed, credit left and the statement, and a payment is a transfer', async ({ page }) => {
  await signIn(page)
  const card = tag('Visa')
  await page.getByRole('link', { name: 'Settings', exact: true }).first().click()
  await page.getByRole('region', { name: 'Accounts' }).getByRole('button', { name: 'Add account' }).click()
  const dialog = page.getByRole('dialog', { name: 'New account' })
  await dialog.getByLabel('Name').fill(card)
  await dialog.getByLabel('Type').selectOption({ label: 'Credit card' })
  await expect(dialog.getByLabel('Minimum balance (৳)')).toHaveCount(0)
  await dialog.getByLabel('Owed when you started (৳)').fill('2000')
  await dialog.getByLabel('Credit limit (৳)').fill('10000')
  // A statement that closed before today, so today's payment counts against it,
  // and a due day of tomorrow, so that statement is still ahead of its due date
  // on any day of the month (on the last day, tomorrow's day is the 1st).
  const today = todayIn()
  const dueDay = Number(addDays(today, 1).slice(8))
  const statementDay = Number(today.slice(8)) === 1 ? 3 : 1
  await dialog.getByLabel('Statement day').selectOption(String(statementDay))
  await dialog.getByLabel('Payment due day').selectOption(String(dueDay))
  await dialog.getByLabel('Minimum payment (%)').fill('5')
  await dialog.getByLabel('But at least (৳)').fill('500')
  await expectNoSeriousA11yIssues(page)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('region', { name: 'Accounts' }).getByRole('button', { name: new RegExp(card) })).toContainText('৳8,000.00 available of ৳10,000.00')

  await mainNav(page).getByRole('link', { name: 'Add' }).click()
  const panel = page.getByRole('region', { name: 'Credit cards' })
  const row = panel.getByRole('listitem').filter({ hasText: card })
  await expect(row).toContainText('৳8,000.00 available of ৳10,000.00 · 20% used')
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20')
  // The ৳2,000 owed at the start was on the books at the last statement.
  await expect(row).toContainText('Pay ৳2,000.00 by')
  await expect(row).toContainText('Minimum ৳500.00')
  await expectNoSeriousA11yIssues(page)

  await page.getByRole('radio', { name: 'Transfer' }).click()
  await page.getByLabel('Amount in taka').fill('2000')
  await page.getByLabel('From account').selectOption({ label: 'Cash' })
  await page.getByLabel('To account').selectOption({ label: card })
  await page.getByRole('button', { name: 'Save transfer' }).click()
  await expect(row).toContainText('is paid')
  await expect(row).toContainText('৳10,000.00 available of ৳10,000.00 · 0% used')
})
