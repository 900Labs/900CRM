import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// Run after the production build. Keep this preview separate from the dev server.
const url = 'http://127.0.0.1:1421';

export default defineConfig({
  ...base,
  workers: 3,
  use: { ...base.use, baseURL: url },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
  ],
  webServer: {
    command: 'npm --workspace apps/desktop run preview -- --host 127.0.0.1 --port 1421 --strictPort',
    url,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
