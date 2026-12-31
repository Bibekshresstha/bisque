import { defineConfig, devices } from '@playwright/test';

// PORT moves the local runner off 3125 when something else is already using it.
const PORT = Number(process.env.PORT ?? 3125);
// Set E2E_BASE_URL to test a deployed site instead of the local runner.
const remote = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: remote ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // CI machines have no GPU: let Chromium fall back to its software WebGL for the 3D tests.
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: remote
    ? undefined
    : {
        command: 'npx tsx src/dev.ts',
        port: PORT,
        env: { PORT: String(PORT) },
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      },
});
