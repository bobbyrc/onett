import { defineConfig } from '@playwright/test';
import { previewPort } from './playwright.port';
const PORT = await previewPort('ONETT_WALK_PORT');
export default defineConfig({
  testDir: './e2e',
  testMatch: 'config-walk.spec.ts',
  outputDir: './e2e-results/walk-traces',
  fullyParallel: true,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    browserName: 'chromium',
    launchOptions: { args: ['--disable-gpu', '--force-color-profile=srgb'] },
  },
  webServer: { command: `npx vite preview --host 127.0.0.1 --port ${PORT} --strictPort`, url: `http://127.0.0.1:${PORT}`, reuseExistingServer: false },
});
