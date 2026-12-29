import { describe, expect, it } from "vitest";
import { MODULES } from "@/app/_shell/modules";
import { activePlace, hidesMenu, MORE, PLACES } from "@/app/_shell/navigation";

describe("navigation", () => {
  it("reaches every module, from the five places or from More", () => {
    const reached = [...PLACES.map((p) => p.href), ...MORE.flatMap((g) => g.links.map((l) => l.href))];
    for (const m of MODULES) expect(reached, m.label).toContain(m.href);
    expect(new Set(reached).size).toBe(reached.length);
  });

  it.each([
    ["/", "today"],
    ["/digest", "today"],
    ["/portfolio/income", "portfolio"],
    ["/research", "companies"],
    ["/research/security/123", "companies"],
    ["/research/discover/market", "companies"],
    ["/research/scorecard", "companies"],
    ["/watchlists", "watchlist"],
    ["/briefing", "more"],
    ["/settings/audit-log", "more"],
    ["/more", "more"],
    ["/login", undefined],
  ])("marks %s as %s", (path, place) => {
    expect(activePlace(path)).toBe(place);
  });

  it("shows no menu on sign-in and connector consent", () => {
    expect(["/login", "/oauth/consent", "/", "/portfolio"].map(hidesMenu)).toEqual([true, true, false, false]);
  });
});
