import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// See scripts/setup-e2e-libs.sh: NSS libs for headless Chromium without root.
const extraLibs = join(homedir(), '.cache/yanota/e2e-libs/usr/lib/x86_64-linux-gnu');
const env = existsSync(extraLibs)
  ? { ...process.env, LD_LIBRARY_PATH: [extraLibs, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') } as Record<string, string>
  : undefined;

const ci = !!process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: ci,
  // One retry in CI: a test that fails and then passes is reported as flaky instead of failing the job.
  retries: ci ? 1 : 0,
  reporter: ci ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    launchOptions: env ? { env } : {},
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: 'pages.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 } },
    },
    {
      // The production build under the GitHub Pages base path.
      name: 'pages',
      testMatch: 'pages.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 860 }, baseURL: 'http://localhost:4174/yanota/' },
    },
  ],
  webServer: [
    {
      command: 'npm run dev -- --host localhost',
      url: 'http://localhost:5173',
      reuseExistingServer: !ci,
    },
    {
      command: 'vite build --outDir dist-pages --emptyOutDir && vite preview --outDir dist-pages --host localhost --port 4174 --strictPort',
      url: 'http://localhost:4174/yanota/',
      env: { BASE_PATH: '/yanota/' },
      // Not 4173 (vite preview's default) and never reused: it must be this build under /yanota/.
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
