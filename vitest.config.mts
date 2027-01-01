import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts", "src/**/*.test.ts", "scripts/**/*.test.ts"],
    environment: "node",
    // Migrates the integration test database once per run; each file loads a copy.
    globalSetup: ["tests/global-setup.ts"],
    // Shifts the clock when TEST_DAYS_AHEAD is set (CI runs the tests both ways).
    setupFiles: ["tests/clock-ahead.ts"],
    // Integration tests build a fresh PGlite database and replay every migration
    // (40+), sometimes inside the test itself; on a busy CI runner that passes
    // the 5 s default. Unit tests finish far below either limit.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // Soft coverage (#245): reported in CI, no threshold fails the build yet.
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts", "src/**/*.tsx"],
      exclude: ["src/**/*.test.ts", "src/**/*.d.ts", "src/app/**", "src/**/ui/**"],
      reporter: ["text-summary", "json-summary"],
      reportsDirectory: "coverage",
    },
  },
});
