import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRbaCopy } from "./rba-abs-figures";

// Excerpts of the live tables, read on 2026-12-30.
const table = (name: string) => ({ body: readFileSync(new URL(`./fixtures/rba-${name}-excerpt.csv`, import.meta.url), "utf8") });
const read = (id: string, name: string) => parseRbaCopy(table(name), { id }).map((o) => [o.period, o.value.toString()]);

describe("ABS headline figures from the RBA's tables (D-163)", () => {
  it("gives the figures and periods the ABS's own service gave on 20 December 2026", () => {
    expect(read("cpi", "g4")).toEqual([["2026-10", "4.9"], ["2026-09", "4.3"]]);
    expect(read("unemployment", "h5")).toEqual([["2026-11", "4.8"], ["2026-10", "4.9"]]);
    expect(read("wages", "h4")).toEqual([["2026-Q3", "3.5"], ["2026-Q2", "3.2"]]);
    // 720,867 / 718,443 - 1 = 0.34%; 718,443 / 714,740 - 1 = 0.52%.
    expect(read("gdp", "h1")).toEqual([["2026-Q3", "0.3"], ["2026-Q2", "0.5"]]);
  });

  it("fails loudly when the series is gone or the dates are not quarter ends", () => {
    expect(() => read("cpi", "h5")).toThrow(/no series/);
    expect(() => parseRbaCopy({ body: table("h4").body.replace("30/09/2026", "31/10/2026") }, { id: "wages" })).toThrow(/end of a quarter/);
    expect(() => parseRbaCopy(table("h4"), { id: "retail" })).toThrow(/no table/);
  });
});
