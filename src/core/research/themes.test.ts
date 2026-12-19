import { describe, expect, it } from "vitest";
import { themeMembers, type ThemeLink } from "./themes";

const theme = { kind: "theme", id: "t1", label: "Made-up theme" };
const sec = (id: string, label: string) => ({ kind: "security", id, label });
const link = (from: ThemeLink["from"], to: ThemeLink["to"], source: string | null, validTo: string | null = null): ThemeLink => ({ from, to, validTo, source: source ? { title: source } : null });

describe("themeMembers", () => {
  it("lists current member companies with their sources, either link direction", () => {
    const r = themeMembers(
      "t1",
      [
        link(sec("b", "ASX:BBB"), theme, "Made-up report"),
        link(theme, sec("a", "ASX:AAA"), null),
        link(sec("b", "ASX:BBB"), theme, "Another made-up report"),
        link(sec("c", "ASX:CCC"), theme, "Old report", "2026-12-01"),
        link(sec("d", "ASX:DDD"), { kind: "commodity", id: "x", label: "Lithium" }, "Unrelated"),
      ],
      "2026-12-19",
    );
    expect(r.members).toEqual([
      { securityId: "a", label: "ASX:AAA", sources: [] },
      { securityId: "b", label: "ASX:BBB", sources: ["Another made-up report", "Made-up report"] },
    ]);
    expect(r.unsourced).toBe(1);
  });

  it("keeps a link that ends after today", () => {
    expect(themeMembers("t1", [link(sec("c", "ASX:CCC"), theme, "s", "2027-01-01")], "2026-12-19").members).toHaveLength(1);
  });
});
