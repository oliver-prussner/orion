import { describe, expect, it } from "vitest";
import { keywords, triageEvent, type TriageSecurity } from "./triage";

// Made-up companies and theses.
const held = (pillars: TriageSecurity["pillars"] = []): TriageSecurity => ({ securityId: "s1", ticker: "ZZX", held: true, onWatchlist: false, pillars });
const offList: TriageSecurity = { securityId: "s2", ticker: "ZZY", held: false, onWatchlist: false, pillars: [] };

const pillars = [
  { title: "Low-cost graphite production", killCriteria: "Feasibility study shows costs above the incentive price", indicatorLabels: ["Operating margin at least 25%"] },
  { title: "Funded to first production", killCriteria: "A deeply discounted placement", indicatorLabels: [] },
];

describe("keywords", () => {
  it("keeps words of four or more letters, drops common words and plural s", () => {
    expect([...keywords("The Placements were above the incentive prices")].sort()).toEqual(["incentive", "placement", "price"]);
  });
});

describe("triageEvent", () => {
  it("rates by category and says why", () => {
    const t = triageEvent({ kind: "announcement", category: "dividend", title: "Dividend declared", sourceMateriality: null }, [held()]);
    expect(t.materiality).toBe("notable");
    expect(t.reasons).toEqual(["It is a dividend, usually notable.", "You hold ZZX."]);
    expect(t.matches).toEqual([]);
  });

  it("raises to the source's rating when that is higher", () => {
    const t = triageEvent({ kind: "announcement", category: "other", title: "Drilling update", sourceMateriality: "material" }, [held()]);
    expect(t.materiality).toBe("material");
    expect(t.reasons).toContain("The source marks it material.");
  });

  it("rates a company ollie neither holds nor watches one step lower", () => {
    expect(triageEvent({ kind: "announcement", category: "results", title: "Half year results", sourceMateriality: null }, [offList]).materiality).toBe("notable");
    expect(triageEvent({ kind: "announcement", category: "other", title: "Investor presentation", sourceMateriality: null }, [offList]).materiality).toBe("info");
  });

  it("caps short positions and macro releases at notable", () => {
    const t = triageEvent({ kind: "short_position", category: "ownership", title: "Short position", sourceMateriality: "material" }, [held()]);
    expect(t.materiality).toBe("notable");
  });

  it("matches a kill criterion and makes the event material", () => {
    const t = triageEvent({ kind: "announcement", category: "capital", title: "Placement to raise $20m at a 25% discount", sourceMateriality: null }, [held(pillars)]);
    expect(t.materiality).toBe("material");
    expect(t.matches).toEqual([{ securityId: "s1", pillarIndex: 1, pillarTitle: "Funded to first production", killCriteria: true, why: 'Mentions "placement", from this pillar\'s kill criteria.' }]);
    expect(t.reasons.at(-1)).toBe("It may touch a kill criterion: Funded to first production.");
  });

  it("matches a pillar's subject and raises info to notable", () => {
    const t = triageEvent({ kind: "announcement", category: "other", title: "Graphite offtake signed", sourceMateriality: null }, [held(pillars)]);
    expect(t.materiality).toBe("notable");
    expect(t.matches.map((m) => [m.pillarIndex, m.killCriteria])).toEqual([[0, false]]);
  });

  it("links results to pillars that watch financial measures", () => {
    const t = triageEvent({ kind: "filing", category: "results", title: "Annual report 2026", sourceMateriality: null }, [held(pillars)]);
    expect(t.matches).toEqual([{ securityId: "s1", pillarIndex: 0, pillarTitle: "Low-cost graphite production", killCriteria: false, why: "Results update the financial measures this pillar watches." }]);
  });

  it("names watched companies when none is held", () => {
    const watched: TriageSecurity = { ...offList, onWatchlist: true };
    expect(triageEvent({ kind: "announcement", category: "governance", title: "Director appointed", sourceMateriality: null }, [watched]).reasons).toContain("ZZY is on a watchlist.");
  });
});
