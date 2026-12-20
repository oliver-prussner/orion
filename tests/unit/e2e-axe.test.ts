import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Specs run axe through tests/e2e/axe.ts, which waits for the streamed <title> first;
// a bare AxeBuilder scan after a Server Action made CI flaky (document-title).
describe("end-to-end accessibility checks", () => {
  const dir = join("tests", "e2e");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".spec.ts"))) {
    it(`${file} uses the shared axe helper`, () => {
      expect(readFileSync(join(dir, file), "utf8")).not.toMatch(/new AxeBuilder|@axe-core\/playwright/);
    });
  }
});
