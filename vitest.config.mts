import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts", "src/**/*.test.ts", "scripts/**/*.test.ts"],
    environment: "node",
    // PGlite integration tests take 3 to 5 seconds each on a busy GitHub runner; the
    // 5 second default made them time out at random (D-034: flakes are fixed, not re-run).
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
