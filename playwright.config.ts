import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: {
    timeout: 5_000,
  },
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:1420',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm --workspace apps/desktop run dev -- --host 127.0.0.1',
    url: 'http://127.0.0.1:1420',
    // A preflight switches build flags between runs and must start its own server.
    reuseExistingServer: !process.env.CI && process.env.CRM_PREFLIGHT !== '1',
    timeout: 120_000,
  },
});
