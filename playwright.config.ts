import { defineConfig, devices } from '@playwright/test'

// Browser checks run against the production build with a throwaway synthetic database.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:8788', trace: 'retain-on-failure' },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } } },
  ],
  webServer: {
    command: 'node scripts/e2e-server.ts',
    url: 'http://127.0.0.1:8788/api/health',
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
