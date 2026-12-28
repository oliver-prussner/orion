import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const LOCKED_PORT = 3101;
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: isCI,
  // No retries anywhere (#245): a flaky test must be seen and fixed, not hidden by a second run.
  retries: 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    // Tests see each screen at rest. tests/e2e/motion.spec.ts turns movement back on.
    contextOptions: { reducedMotion: "reduce" },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Optional: point at an already-installed Chromium instead of `npx playwright install`.
        launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined },
      },
    },
  ],
  webServer: [
    {
      // CI builds first, then tests the production server. Locally, the dev server is enough.
      // No Supabase project in tests, so the sign-in check is bypassed (see src/core/auth/config.ts).
      command: isCI ? `npm run start -- --port ${PORT}` : `npm run dev -- --port ${PORT}`,
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: !isCI,
      timeout: 120_000,
      env: { ORION_E2E_AUTH_BYPASS: "1" },
    },
    // A second production server without the bypass proves the app fails closed (tests/e2e/auth.spec.ts).
    ...(isCI
      ? [
          {
            command: `npm run start -- --port ${LOCKED_PORT}`,
            url: `http://localhost:${LOCKED_PORT}/login`,
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
