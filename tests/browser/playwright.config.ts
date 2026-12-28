import { defineConfig } from '@playwright/test';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..'), CI = !!process.env.CI;
// Every page at a desk's width and a phone's. Each is opened light, checked, switched to dark with the page's own button, and checked again.
export default defineConfig({
  testDir: import.meta.dirname, outputDir: path.join(root, 'test-results'), globalSetup: path.join(import.meta.dirname, 'setup.ts'),
  fullyParallel: true, forbidOnly: CI, retries: 0, workers: 4, timeout: 300_000, expect: { timeout: 20_000 }, // the longest reports take minutes on a small machine
  reporter: CI ? [['list'], ['github'], ['html', { open: 'never', outputFolder: path.join(root, 'playwright-report') }]] : [['list']],
  // The full browser: on Windows the small headless one takes seconds to open each page.
  use: { channel: 'chromium', trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'en-GB', timezoneId: 'Europe/London', reducedMotion: 'reduce' } as object,
  projects: [
    { name: 'desk', use: { viewport: { width: 1440, height: 1000 } } },
    { name: 'phone', testMatch: /pages\.spec/, use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
});
