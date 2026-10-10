import { defineConfig, devices } from '@playwright/test';
import { isolatedDatabaseUrl, localTestWebUrl } from './scripts/lib/test-environment.mjs';

// Even a manually prepared server must be explicitly isolated; never fall back to dev.
isolatedDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? '' });
const baseURL = localTestWebUrl(process.env.TEST_WEB_URL).origin;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium-mobile', use: { ...devices['Pixel 7'] } }],
});
