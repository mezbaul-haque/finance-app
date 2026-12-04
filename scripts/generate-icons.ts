// Renders public/icons/icon.svg into the PNG sizes the web app manifest and iOS need.
// Run with: node scripts/generate-icons.ts   (uses the Playwright Chromium already installed for tests)
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'

const dir = path.resolve(import.meta.dirname, '..', 'public', 'icons')
const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8')
const sizes: [string, number][] = [['icon-192.png', 192], ['icon-512.png', 512], ['maskable-512.png', 512], ['apple-touch-icon.png', 180], ['favicon-32.png', 32]]

const browser = await chromium.launch()
const page = await browser.newPage()
for (const [name, size] of sizes) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`)
  await page.screenshot({ path: path.join(dir, name), clip: { x: 0, y: 0, width: size, height: size } })
  console.log(`wrote ${name}`)
}
await browser.close()
