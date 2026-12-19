import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CODE_PREFIXES, securityCode } from "../e2e/codes";

const dir = join(__dirname, "..", "e2e");
const specs = readdirSync(dir).filter((f) => f.endsWith(".spec.ts"));

describe("e2e security code prefixes (#245)", () => {
  it("builds a six-character code from a registered prefix", () => {
    expect(securityCode("Q")).toMatch(/^Q\d{5}$/);
    expect(securityCode("IP")).toMatch(/^IP\d{4}$/);
    expect(() => securityCode("ZZ" as never)).toThrow(/not registered/);
  });

  it("names a spec file that exists for every prefix", () => {
    for (const [prefix, file] of Object.entries(CODE_PREFIXES)) {
      expect(specs, `${prefix} points at ${file}`).toContain(file);
    }
  });

  it("is used by each spec only with its own prefixes, and no spec builds a code by hand", () => {
    for (const file of specs) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(text, `${file} builds a code without securityCode()`).not.toMatch(/`[A-Z]{1,4}\$\{String\(Date\.now\(\)\)/);
      for (const match of text.matchAll(/securityCode\("([A-Z]+)"\)/g)) {
        const prefix = match[1]!;
        expect(CODE_PREFIXES[prefix], `${file} uses unregistered prefix ${prefix}`).toBeDefined();
        expect(CODE_PREFIXES[prefix], `prefix ${prefix} belongs to ${CODE_PREFIXES[prefix]}, not ${file}`).toBe(file);
      }
    }
  });
});
