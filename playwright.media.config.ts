import { defineConfig } from '@playwright/test'

// Media capture only (README screenshots and demo GIF frames):
// `npm run media:capture`. Kept out of the e2e suite and CI.
export default defineConfig({
  testDir: './e2e/media',
  workers: 1,
  reporter: 'list',
  timeout: 300_000
})
