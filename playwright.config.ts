import { defineConfig, devices } from '@playwright/test';

// PORT moves the local runner off 3125 when something else is already using it.
const PORT = Number(process.env.PORT ?? 3125);
// Set E2E_BASE_URL to test a deployed site instead of the local runner.
const remote = process.env.E2E_BASE_URL;

const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } };
const phone = devices['Pixel 7'];

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: remote ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // CI machines have no GPU: let Chromium fall back to its software WebGL for the @live-3d tests.
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  // CI has no GPU, so a test that makes the scenes draw on its software renderer (tagged @live-3d)
  // starves every browser on the machine. Those run last, one at a time, after the rest pass.
  projects: [
    { name: 'desktop', use: desktop, grepInvert: /@live-3d/ },
    { name: 'phone', use: phone, grepInvert: /@live-3d/ },
    { name: 'desktop live 3D', use: desktop, grep: /@live-3d/, workers: 1, dependencies: ['desktop', 'phone'] },
    { name: 'phone live 3D', use: phone, grep: /@live-3d/, workers: 1, dependencies: ['desktop live 3D'] },
    // Engine checks: tests tagged @engines also run in WebKit (iPhone) and Firefox, locally
    // (CI installs Chromium only).
    ...(process.env.CI
      ? []
      : [
          { name: 'iphone-webkit', use: devices['iPhone 13'], grep: /@engines/ },
          { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1366, height: 800 } }, grep: /@engines/ },
        ]),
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
