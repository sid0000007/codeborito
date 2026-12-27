import { defineConfig, devices } from '@playwright/test';
import { API_PORT, API_URL, WEB_ORIGIN, WEB_PORT } from './support/env';

/**
 * Starts a private API and `next dev` on their own ports (the regular dev stack can keep
 * running) against the database in the root .env. No worker, GitHub or LLM is needed: the
 * global setup seeds a learner with a finished analysis and a ready lecture.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  globalSetup: './support/global-setup.ts',
  globalTeardown: './support/global-teardown.ts',
  use: {
    baseURL: WEB_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'api',
      command: 'node_modules/.bin/tsx src/index.ts',
      cwd: '../apps/api',
      url: `${API_URL}/api/v1/health`,
      env: {
        API_HOST: '127.0.0.1',
        API_PORT: String(API_PORT),
        WEB_ORIGIN,
        DEV_LOGIN_ENABLED: 'false',
        LOG_LEVEL: 'warn',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      name: 'web',
      command: `node_modules/.bin/next dev --port ${WEB_PORT}`,
      cwd: '../apps/web',
      url: WEB_ORIGIN,
      env: {
        API_INTERNAL_URL: API_URL,
        // A second `next dev` in apps/web needs its own build directory (and lock).
        NEXT_DIST_DIR: '.next/e2e',
        NEXT_TELEMETRY_DISABLED: '1',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
