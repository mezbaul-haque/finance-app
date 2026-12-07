import { expect, test } from '@playwright/test'
import { addFoodExpense, countTransactions, EMAIL, expectNoSeriousA11yIssues, mainNav, PASSWORD, signIn, tag } from './helpers.ts'

test('signing in shows quick entry; wrong passwords are refused; there is no sign-up', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible()
  await expect(page.getByText(/sign up/i).and(page.getByRole('button'))).toHaveCount(0)
  await page.getByLabel('Email').fill(EMAIL)
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toContainText('don’t match')
  await expectNoSeriousA11yIssues(page)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByLabel('Amount in taka')).toBeFocused()
})

test('Bangla stays selected through sign-in and reload, and accepts Bangla amounts', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Change language to Bangla' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn')
  await expect(page.getByRole('heading', { name: 'স্বাগতম।' })).toBeVisible()
  await page.getByLabel('ইমেইল', { exact: true }).fill(EMAIL)
  await page.getByLabel('পাসওয়ার্ড', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'সাইন ইন', exact: true }).click()
  const amount = page.getByLabel('টাকায় পরিমাণ')
  await amount.fill('২৫০.৫০')
  await page.getByRole('button', { name: 'খাবার', exact: true }).click()
  await page.getByRole('button', { name: 'খরচ সেভ করুন', exact: true }).click()
  await expect(page.getByText(/সেভ হয়েছে.*২৫০\.৫০.*খাবার/)).toBeVisible()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'bn')

  const nav = page.getByRole('navigation', { name: 'প্রধান নেভিগেশন' }).filter({ visible: true })
  await nav.getByRole('link', { name: 'লেনদেন', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'লেনদেন', exact: true })).toBeVisible()
  await nav.getByRole('link', { name: 'হিসাবের সারাংশ' }).click()
  await expect(page.getByRole('heading', { name: 'খাতভিত্তিক খরচ' })).toBeVisible()
  await page.getByRole('link', { name: 'সেটিংস', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'সেটিংস', exact: true })).toBeVisible()
  await expectNoSeriousA11yIssues(page)
  await page.getByRole('button', { name: 'ইংরেজি ভাষা বেছে নিন' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
})

test('recording an expense updates the view from the saved record without reloading everything', async ({ page }) => {
  await signIn(page)
  const requests: string[] = []
  page.on('request', request => { if (request.url().includes('/api/')) requests.push(`${request.method()} ${new URL(request.url()).pathname}`) })

  const spent = page.locator('#month-title').locator('xpath=ancestor::section[1]').locator('dd').first()
  const taka = (text: string | null) => Number((text ?? '').replace(/[^\d.]/g, ''))
  const before = taka(await spent.textContent())
  await page.getByLabel('Amount in taka').fill('250.50')
  await page.getByRole('button', { name: 'Food', exact: true }).click()
  await page.getByRole('button', { name: '+ Add place or note' }).click()
  await page.getByLabel('Where / what').fill(`Lunch ${tag('e2e-quick')}`)
  await page.getByRole('button', { name: 'Save expense' }).click()

  await expect(page.getByText('Saved ৳250.50 · Food')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Recent' }).getByText(`Lunch ${tag('e2e-quick')}`)).toBeVisible()
  await expect(page.getByLabel('Amount in taka')).toHaveValue('')
  expect(requests).toEqual(['POST /api/transactions'])
  // The card shows whole taka, so allow for rounding.
  await expect.poll(async () => taka(await spent.textContent())).toBeGreaterThanOrEqual(before + 250)
  expect(taka(await spent.textContent())).toBeLessThanOrEqual(before + 251)
  expect(await countTransactions(page, tag('e2e-quick'))).toBe(1)
  await expectNoSeriousA11yIssues(page)
})

test('a lost response can be retried without creating a duplicate', async ({ page }) => {
  await signIn(page)
  let dropped = false
  await page.route('**/api/transactions', async route => {
    if (route.request().method() === 'POST' && !dropped) {
      dropped = true
      await route.fetch() // the server saves the entry…
      await route.abort('connectionreset') // …but the phone never hears back.
      return
    }
    await route.continue()
  })
  await page.getByLabel('Amount in taka').fill('99')
  await page.getByRole('button', { name: 'Transport', exact: true }).click()
  await page.getByRole('button', { name: '+ Add place or note' }).click()
  await page.getByLabel('Where / what').fill(`Rickshaw ${tag('e2e-retry')}`)
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(page.getByRole('alert')).toContainText('Retrying is safe')
  await page.getByRole('button', { name: 'Retry save' }).click()
  await expect(page.getByText('Saved ৳99.00 · Transport')).toBeVisible()
  expect(await countTransactions(page, tag('e2e-retry'))).toBe(1)
})

test('double-tapping Save sends one request', async ({ page }) => {
  await signIn(page)
  let posts = 0
  await page.route('**/api/transactions', async route => {
    if (route.request().method() === 'POST') {
      posts++
      await new Promise(resolve => setTimeout(resolve, 400))
    }
    await route.continue()
  })
  await page.getByLabel('Amount in taka').fill('40')
  await page.getByRole('button', { name: 'Food', exact: true }).click()
  await page.getByRole('button', { name: '+ Add place or note' }).click()
  await page.getByLabel('Where / what').fill(`Tea ${tag('e2e-double')}`)
  const save = page.getByRole('button', { name: 'Save expense' })
  await save.dblclick()
  await expect(page.getByText('Saved ৳40.00 · Food')).toBeVisible()
  expect(posts).toBe(1)
  expect(await countTransactions(page, tag('e2e-double'))).toBe(1)
})

for (const kind of ['expense', 'income'] as const) {
  test(`editing and deleting a transaction (${kind}) shows the saved edit time`, async ({ page }) => {
    const merchant = `Update time ${tag(`e2e-edit-${kind}`)}`
    await signIn(page)
    if (kind === 'income') await page.getByRole('radio', { name: /^income$/i }).click()
    await page.getByLabel('Amount in taka').fill('75')
    await page.getByRole('button', { name: kind === 'income' ? 'Salary' : 'Food', exact: true }).click()
    await page.getByRole('button', { name: '+ Add place or note' }).click()
    await page.getByLabel(kind === 'income' ? 'From' : 'Where / what', { exact: true }).fill(merchant)
    await page.getByRole('button', { name: `Save ${kind}` }).click()
    const entry = page.getByRole('region', { name: 'Recent' }).getByRole('button', { name: new RegExp(merchant) })
    await expect(entry.getByText(/^Added:/)).toBeVisible()
    await expect(entry.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/)
    await entry.click()
    const dialog = page.getByRole('dialog', { name: 'Edit transaction' })
    await expect(dialog.getByText('Last updated', { exact: false })).toHaveCount(0)
    const originalDate = await dialog.getByLabel('Date', { exact: true }).inputValue()
    await dialog.getByLabel('Amount (৳)').fill('80')

    const saved = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/transactions/'))
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    const response = await saved
    expect(response.ok()).toBeTruthy()
    const { transaction } = await response.json()
    await expect(dialog).toBeHidden()
    await expect(entry).toContainText('৳80.00')
    await page.reload()
    await expect(entry.getByText(/^Updated:/)).toBeVisible()
    await expect(entry.locator('time')).toHaveAttribute('datetime', transaction.updatedAt)
    await entry.click()
    await expect(dialog.getByText('Last updated', { exact: false })).toBeVisible()
    await expect(dialog.locator('time')).toHaveAttribute('datetime', transaction.updatedAt)
    await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue(originalDate)
    await dialog.getByRole('button', { name: 'Delete' }).click()
    await dialog.getByRole('button', { name: 'Delete for good' }).click()
    await expect(entry).toHaveCount(0)
  })
}

test('insights and settings screens work', async ({ page }) => {
  await signIn(page)
  await addFoodExpense(page)
  await mainNav(page).getByRole('link', { name: 'Insights' }).click()
  await expect(page.getByRole('heading', { name: 'Spending by category' })).toBeVisible()
  await page.getByRole('button', { name: /^(Set budget|Edit) for Food$/ }).click()
  await page.getByLabel('Monthly budget for Food in taka').fill('100')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Over budget').first()).toBeVisible()
  await expectNoSeriousA11yIssues(page)

  await page.goto('/settings')
  await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Categories' })).toBeVisible()
  await expectNoSeriousA11yIssues(page)
})

test('no screen scrolls sideways on a small phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone')
  await page.setViewportSize({ width: 320, height: 640 })
  await signIn(page)
  const paths = await mainNav(page).getByRole('link').evaluateAll((links: Element[]) => links.map(link => new URL((link as HTMLAnchorElement).href).pathname))
  expect(paths.length).toBeGreaterThan(2)
  for (const path of [...paths, '/settings']) {
    await page.goto(path)
    await expect(page.locator('main h1').first()).toBeAttached()
    await page.waitForLoadState('networkidle')
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320)
  }
})

test('the app is installable and keeps private API responses out of the service worker cache', async ({ page }) => {
  await signIn(page)
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  expect(manifest).toMatchObject({ display: 'standalone', start_url: '/', name: 'Finance' })
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']))
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok()).toBe(true)
  expect((await page.request.get('/icons/apple-touch-icon.png')).ok()).toBe(true)

  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()
  await expect(page.getByLabel('Amount in taka')).toBeVisible()
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
  const cached = await page.evaluate(async () => {
    const urls: string[] = []
    for (const key of await caches.keys()) for (const request of await (await caches.open(key)).keys()) urls.push(new URL(request.url).pathname)
    return urls
  })
  expect(cached.length).toBeGreaterThan(5)
  expect(cached.filter(url => url.startsWith('/api/'))).toEqual([])
  const headers = (await page.request.get('/api/bootstrap')).headers()
  expect(headers['cache-control']).toBe('no-store')
})

test('timing under mobile conditions', async ({ page, browserName }, testInfo) => {
  test.skip(browserName !== 'chromium' || testInfo.project.name !== 'phone', 'Measured once, on the phone profile')
  await signIn(page)
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await session.send('Network.enable')
  // Roughly a mid-range phone on a decent 4G connection: 40 ms extra latency each way.
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 80, downloadThroughput: 1_500_000, uploadThroughput: 750_000 })
  await page.reload()
  await expect(page.getByRole('button', { name: 'Save expense' })).toBeEnabled()
  await page.getByLabel('Amount in taka').fill('10')
  await page.getByRole('button', { name: 'Food', exact: true }).click()
  await page.getByRole('button', { name: 'Save expense' }).click()
  await expect(page.getByText('Saved ৳10.00 · Food')).toBeVisible()
  const samples = await page.evaluate(() => (window as unknown as { __financePerf: { name: string; ms: number }[] }).__financePerf)
  const summary = samples.map(sample => `${sample.name}: ${sample.ms} ms`).join('; ')
  testInfo.annotations.push({ type: 'timing', description: summary })
  console.log(`Timing (4× CPU slowdown, 80 ms RTT): ${summary}`)
  const get = (name: string) => samples.find(sample => sample.name === name)?.ms ?? Infinity
  expect(get('open → amount field ready')).toBeLessThan(3000)
  expect(get('Save → confirmed')).toBeLessThan(1500)
})

test('no tab label is cut off on a small phone, in English or Bangla', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone')
  await signIn(page)
  const clipped = () => page.locator('[data-tab-label]').evaluateAll((labels: Element[]) =>
    labels.filter(label => label.scrollWidth > label.clientWidth + 0.5).map(label => label.textContent))
  await expect(page.locator('[data-tab-label]')).toHaveCount(5)
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 })
    expect(await clipped(), `English at ${width}px`).toEqual([])
  }
  await page.getByRole('button', { name: 'Change language to Bangla' }).click()
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 })
    expect(await clipped(), `Bangla at ${width}px`).toEqual([])
  }
  // The short label is part of the full name, which screen readers hear.
  await expect(page.getByRole('navigation', { name: 'প্রধান নেভিগেশন' }).filter({ visible: true }).getByRole('link', { name: 'কেনার সিদ্ধান্ত' })).toContainText('সিদ্ধান্ত')
  await page.getByRole('button', { name: 'ইংরেজি ভাষা বেছে নিন' }).click()
})
