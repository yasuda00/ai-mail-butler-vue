import { defineConfig } from '@playwright/test'

const browserOrigin = 'http://localhost:5173'

export default defineConfig({
  testDir: './tests',
  use: {
    baseURL: browserOrigin,
    browserName: 'chromium',
  },
  webServer: [
    {
      command: 'node tests/fixtures/backend.mjs',
      port: 3000,
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev',
      port: Number(new URL(browserOrigin).port),
      reuseExistingServer: false,
    },
  ],
})
