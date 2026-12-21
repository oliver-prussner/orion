import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Driver tests: repositories against a real Postgres through postgres.js, the
 * driver production uses. The main suite runs on PGlite, which accepts values
 * postgres.js rejects (a Date in raw SQL broke the job runner in production
 * on 2026-12-19, PR 347). Needs DRIVER_DATABASE_URL (a server where the test
 * may create and drop a database); CI's end-to-end job provides one.
 */
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/driver/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
