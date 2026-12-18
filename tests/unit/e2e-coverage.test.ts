import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MODULES } from "@/app/_shell/modules";

// Issue #109: every shipped module has at least one Playwright flow against the e2e database.
// A module joins this check as soon as it ships; list it here only while it is blocked.
const NOT_SHIPPED: Record<string, string> = {
  chat: "Blocked by D-018 (no Claude API spend); the shell test covers its placeholder page.",
};

describe("end-to-end coverage", () => {
  for (const m of MODULES) {
    it(`${m.label} has an end-to-end flow`, () => {
      if (m.slug in NOT_SHIPPED) return;
      const spec = join("tests", "e2e", `${m.slug}.spec.ts`);
      expect(existsSync(spec), `${spec} is missing`).toBe(true);
      expect(readFileSync(spec, "utf8")).toMatch(/\btest\(/);
    });
  }

  it("lists only modules that exist", () => {
    for (const slug of Object.keys(NOT_SHIPPED)) expect(MODULES.map((m) => m.slug)).toContain(slug);
  });
});
