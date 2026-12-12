import { defineConfig } from '@playwright/test';

const PORT = 4173;
const CI = !!process.env.CI;
const FAKE_MEDIA = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];
const base = {
  baseURL: `http://127.0.0.1:${PORT}`,
  // Locally use the installed Chrome; CI installs Playwright's Chromium.
  channel: CI ? undefined : 'chrome',
  permissions: ['microphone', 'camera'],
};

export default defineConfig({
  testDir: 'tests',
  timeout: 30_000,
  fullyParallel: true,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  projects: [
    {
      name: 'app',
      grepInvert: /@gesture/,
      use: { ...base, launchOptions: { args: [...FAKE_MEDIA, '--autoplay-policy=no-user-gesture-required'] } },
    },
    {
      // Real autoplay rules (like Android Chrome): audio needs a tap first.
      name: 'gesture',
      grep: /@gesture/,
      use: { ...base, launchOptions: { args: [...FAKE_MEDIA, '--autoplay-policy=user-gesture-required'] } },
    },
  ],
  webServer: {
    command: `node scripts/serve.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !CI,
  },
});
