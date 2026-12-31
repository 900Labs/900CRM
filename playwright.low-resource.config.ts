import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

const url = 'http://127.0.0.1:17328';

export default defineConfig({
  ...base,
  workers: 1,
  fullyParallel: false,
  repeatEach: 3,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  testMatch: ['**/day-load.smoke.spec.ts', '**/contact-load.smoke.spec.ts', '**/pipeline-load.smoke.spec.ts'],
  reporter: [['list'], ['./scripts/low-resource/reporter.mjs']],
  outputDir: 'test-results/low-resource',
  use: { ...base.use, baseURL: url },
  projects: [4, 6].map((cpuRate) => ({
    name: `chromium-${cpuRate}x`,
    metadata: { cpuRate },
    use: devices['Desktop Chrome'],
  })),
  webServer: {
    command: 'npm --workspace apps/desktop run preview -- --host 127.0.0.1 --port 17328 --strictPort',
    url,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
