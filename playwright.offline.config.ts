import { defineConfig } from '@playwright/test';

// Deliberately exercise the production shell. Vite dev modules are not cached.
export default defineConfig({
  testDir: './offline-tests',
  outputDir: 'test-results/offline',
  reporter: process.env.CI ? [['list'], ['json', { outputFile: 'test-results/offline-results.json' }]] : 'list',
  timeout: 60_000,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    trace: 'retain-on-failure'
  },
  webServer: {
    command: 'npm run preview --workspace apps/web -- --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI
  }
});
