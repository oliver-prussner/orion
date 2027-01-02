import { describe, expect, it } from "vitest";
import type { OrionEvent } from "@/core/db/repositories/events";
import type { IdeaStep } from "@/core/db/repositories/ideas";
import { plainDate, toDecimal, type CurrencyCode } from "@/core/finance";
import type { CurrentThesis } from "@/core/theses/current";
import { lookAgainHeadline, marketHeadline, weeklyBriefing, type BriefingSecurity } from "./weekly";

// Made-up securities, prices and events; hand-checked expectations.
const today = plainDate("2027-03-12"); // Friday; window is 2027-03-05 to 2027-03-12.
const sec = (id: string, held: boolean, watched = !held): BriefingSecurity => ({ id, code: id.toUpperCase(), name: `${id} Ltd`, held, watched });
const close = (securityId: string, date: string, value: string, currency: CurrencyCode = "AUD") => ({ securityId, date: plainDate(date), close: toDecimal(value), currency, provider: "test" });
const event = (id: string, securityId: string, on: string, material: boolean): OrionEvent =>
  ({
    id,
    kind: "announcement",
    category: "other",
    occurredOn: plainDate(on),
    publishedAt: null,
    retrievedAt: new Date(),
    title: `Event ${id}`,
    materiality: material ? "material" : "notable",
    status: "active",
    source: "manual",
    sourceDescription: "Typed",
    url: null,
    details: {},
    manual: true,
    securities: [{ id: securityId, ticker: securityId.toUpperCase(), name: "", exchangeCode: "ASX" }],
  }) as unknown as OrionEvent;
const thesis = (health: "broken" | "watch" | "intact"): CurrentThesis =>
  ({
    thesis: { id: "t", versionNumber: 1 },
    state: {
      health,
      pillars: [
        {
          pillar: { title: "Margins", killCriteria: "Below 10%", indicators: [] },
          health,
          indicators: [{ indicator: { key: "k", kind: "manual", label: "Contract" }, status: health === "broken" ? "fail" : "pass", check: null }],
        },
      ],
    },
  }) as unknown as CurrentThesis;

describe("marketHeadline", () => {
  const D = toDecimal;
  const fund = (label: string, sameMoneyGain: number | null, withDividends = false) => ({ label, withDividends, benchmarkReturn: null, sameMoneyGain: sameMoneyGain === null ? null : D(sameMoneyGain), excess: null, selectionByHolding: new Map(), selectionBySector: new Map(), note: null });
  const year = { from: plainDate("2025-12-19"), to: plainDate("2026-12-19"), gain: D("1200.40") };

  it("compares with the first fund that has prices", () => {
    expect(marketHeadline({ ...year, benchmarks: [fund("ASX 200 (STW)", null), fund("S&P 500 in AUD (IVV)", 2000)] }, "AUD", plainDate("2026-12-19"))).toBe(
      "Over the past year your holdings made $1,200; the same money in the S&P 500 in AUD (IVV) would have made $2,000 before dividends. You are $800 behind.",
    );
    expect(marketHeadline({ ...year, from: plainDate("2026-08-01"), gain: D(-100), benchmarks: [fund("ASX 200 (STW)", -300, true)] }, "AUD", plainDate("2026-12-19"), "Trading")).toBe(
      "Since 1 Aug, Trading lost $100; the same money in the ASX 200 (STW) would have lost $300. You are $200 ahead.",
    );
  });

  it("says nothing without a comparison or over a short stretch", () => {
    const today = plainDate("2026-12-19");
    expect(marketHeadline(null, "AUD", today)).toBeNull();
    expect(marketHeadline({ ...year, benchmarks: [fund("ASX 200 (STW)", null)] }, "AUD", today)).toBeNull();
    expect(marketHeadline({ ...year, from: plainDate("2026-11-01"), benchmarks: [fund("ASX 200 (STW)", 5)] }, "AUD", today)).toBeNull();
  });
});

describe("weeklyBriefing", () => {
  const base = {
    today,
    securities: [sec("aaa", true), sec("bbb", false), sec("ccc", false), sec("ddd", true)],
    closes: [
      // AAA held: 2.00 on Fri 5 Mar -> 1.70 on Thu 11 Mar = -15.00%.
      close("aaa", "2027-03-04", "2.10"),
      close("aaa", "2027-03-05", "2.00"),
      close("aaa", "2027-03-11", "1.70"),
      // BBB watched: 10.00 (Wed 3 Mar, last before window start) -> 10.20 = +2.00%: under 5%, left out.
      close("bbb", "2027-03-03", "10.00"),
      close("bbb", "2027-03-12", "10.20"),
      // CCC watched: 4.00 -> 4.40 = +10.00%.
      close("ccc", "2027-03-05", "4.00"),
      close("ccc", "2027-03-12", "4.40"),
      // DDD held: 1.00 -> 1.01 = +1.00%, kept because held.
      close("ddd", "2027-03-05", "1.00"),
      close("ddd", "2027-03-12", "1.01"),
    ],
    events: [event("e1", "bbb", "2027-03-08", false), event("e2", "aaa", "2027-03-10", true), event("old", "aaa", "2027-03-05", true)],
    theses: new Map([
      ["aaa", thesis("broken")],
      ["ccc", thesis("intact")],
    ]),
    reviewsDue: new Map([["ddd", plainDate("2027-03-01")]]),
    ideas: [
      { id: "i1", securityId: "x", stage: "triaged", reason: "Cheap on EV/resource", source: null, occurredOn: plainDate("2027-03-09"), createdAt: new Date(), ticker: "XXX", securityName: "", exchangeCode: "ASX" },
      { id: "i2", securityId: "y", stage: "spotted", reason: "Old idea", source: null, occurredOn: plainDate("2027-01-01"), createdAt: new Date(), ticker: "YYY", securityName: "", exchangeCode: "ASX" },
      { id: "i3", securityId: "z", stage: "dropped", reason: "Too dear", source: null, occurredOn: plainDate("2027-03-10"), createdAt: new Date(), ticker: "ZZZ", securityName: "", exchangeCode: "ASX" },
    ] satisfies IdeaStep[],
    upcoming: [],
  };

  it("names owned companies nobody has researched, never funds or watched ones, and only when asked", () => {
    const securities = [...base.securities, { ...sec("fff", true), fund: true }];
    const b = weeklyBriefing({ ...base, securities, researched: new Set(["aaa"]) });
    expect(b.ownedUnresearched).toEqual(["DDD"]);
    expect(b.headlines).toContain("You own DDD, but Orion has no research on it yet.");
    // A limit the portfolio is over is not a quiet week.
    expect(weeklyBriefing({ ...base, overLimits: "Over your limits. Largest position: 41.3%, over the 20% limit (ZZA)." }).headlines[1]).toBe("Over your limits. Largest position: 41.3%, over the 20% limit (ZZA).");
    expect(weeklyBriefing({ ...base, securities }).ownedUnresearched).toEqual([]);
  });

  it("lists moves biggest first, keeping held ones and watched ones of 5% or more", () => {
    const b = weeklyBriefing(base);
    expect(b.from).toBe("2027-03-05");
    expect(b.moves.map((m) => [m.code, m.changePercent])).toEqual([
      ["AAA", "-15.00"],
      ["CCC", "10.00"],
      ["DDD", "1.00"],
    ]);
    expect(b.moves[0]).toMatchObject({ from: { date: "2027-03-05", close: "2" }, to: { date: "2027-03-11", close: "1.7" } });
  });

  it("puts material events and ones on a thesis first, and leaves out events before the window", () => {
    const b = weeklyBriefing(base);
    expect(b.events.map((e) => [e.id, e.material, e.touchesThesis])).toEqual([
      ["e2", true, true],
      ["e1", false, false],
    ]);
  });

  it("reports broken theses, reviews due, open ideas and plain headlines", () => {
    const b = weeklyBriefing(base);
    expect(b.theses).toEqual([{ securityId: "aaa", code: "AAA", health: "broken", detail: "Margins: Contract failed. You said give it up if: Below 10%" }]);
    expect(b.reviewsDue).toEqual([{ securityId: "ddd", code: "DDD", dueOn: "2027-03-01" }]);
    expect(b.ideas.open).toEqual({ "Up next": 1, Spotted: 1 });
    expect(b.ideas.recent.map((i) => i.code)).toEqual(["ASX:XXX", "ASX:ZZZ"]);
    expect(b.headlines).toEqual([
      "A reason for owning has failed: AAA.",
      "Big news this week: AAA, Event e2. You have written reasons for owning it.",
      "Moved 10% or more: AAA −15.0%, CCC +10.0%.",
      "1 research review is due.",
    ]);
  });

  it("says when the week was quiet, and skips prices in another currency", () => {
    const b = weeklyBriefing({ ...base, closes: [close("aaa", "2027-03-05", "2", "AUD"), close("aaa", "2027-03-12", "2", "USD")], events: [], theses: new Map(), reviewsDue: new Map() });
    expect(b.moves).toEqual([]);
    expect(b.headlines).toEqual(["A quiet week: no failed reasons, big news, big moves or reviews due."]);
  });

  it("lists the coming week's dates and names reporting companies and the RBA in the headlines", () => {
    const entry = (id: string, date: string, ticker: string | null, title: string) => ({
      id,
      securityId: ticker ? "aaa" : null,
      ticker,
      kind: "results" as const,
      eventDate: plainDate(date),
      confirmed: false,
      title,
      sourceDescription: "Latest date allowed",
      sourceUrl: null,
      manual: false,
      watch: [],
    });
    const b = weeklyBriefing({
      ...base,
      upcoming: [entry("x1", "2027-03-15", "AAA", "Half-year results (Appendix 4D), period ended 31 December 2026 (expected)"), entry("x2", "2027-03-16", null, "RBA cash rate decision (2.30 pm Sydney)"), entry("x3", "2027-03-30", "BBB", "AGM")],
    });
    expect(b.upcoming.map((u) => [u.code, u.date])).toEqual([
      ["AAA", "2027-03-15"],
      ["Market", "2027-03-16"],
    ]);
    expect(b.headlines.slice(-2)).toEqual(["Reporting next week: AAA.", "RBA cash rate decision on 16 Mar."]);
  });

  it("reports the hardest-hitting stress scenario and holdings that move together", () => {
    const b = weeklyBriefing({
      ...base,
      stress: {
        baseCurrency: "AUD" as never,
        results: [],
        worst: { id: "gold-fall-25", name: "Gold falls 25%", changePercent: "-12.50", change: "-1250.00", assumption: null, drivers: [{ code: "AAA", sharePercent: "100" }] },
        movesTogether: [["AAA", "CCC"]],
      },
    });
    expect(b.risk).toMatchObject({ currency: "AUD", worst: { name: "Gold falls 25%" }, movesTogether: [["AAA", "CCC"]] });
    expect(b.headlines).toContain('Worst case tested: "Gold falls 25%" would take 12.5% off the portfolio, mostly AAA.');
    expect(b.headlines).toContain("Moving together, so counted as one holding against your limit: AAA + CCC.");
    expect(weeklyBriefing(base).risk).toBeNull();
  });

  it("lists companies with something new since last looked, those to which most happened first", () => {
    const summary = (total: number, title: string, happened = total) => ({
      total,
      happened,
      byLabel: { fact: total, guidance: 0, estimate: 0, speculation: 0 },
      highlights: [{ id: "x", securityId: "aaa", kind: "event" as const, date: "2027-03-10", recordedAt: new Date("2027-03-10T00:00:00Z"), title, detail: null, label: "fact" as const, source: "Example", url: null, important: true, routine: false }],
    });
    const b = weeklyBriefing({
      ...base,
      sinceLastLooked: [
        { securityId: "ccc", seenAt: new Date("2027-03-01T00:00:00Z"), summary: summary(1, "One") },
        { securityId: "aaa", seenAt: null, summary: summary(2, "Two") },
      ],
    });
    expect(b.sinceLastLooked.map((s) => [s.code, s.total, s.counts, s.seenOn])).toEqual([
      ["AAA", 2, "2 facts", null],
      ["CCC", 1, "1 fact", "2027-03-01"],
    ]);
    expect(b.headlines).toContain("New since you last looked: AAA (2), CCC (1).");
    // Twelve new scores and valuations from Orion itself do not outrank one story, and make no headline.
    const own = weeklyBriefing({ ...base, sinceLastLooked: [{ securityId: "aaa", seenAt: null, summary: summary(12, "Own", 0) }, { securityId: "ccc", seenAt: null, summary: summary(3, "One", 1) }] });
    expect(own.sinceLastLooked.map((s) => [s.code, s.happened])).toEqual([["CCC", 1], ["AAA", 0]]);
    expect(own.headlines).toContain("New since you last looked: CCC (1).");
    const seven = ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ securityId: id, seenAt: null, summary: summary(1, id) }));
    expect(weeklyBriefing({ ...base, sinceLastLooked: seven }).headlines.find((h) => h.startsWith("New since"))).toMatch(/ and 2 more companies\.$/);
    expect(weeklyBriefing(base).sinceLastLooked).toEqual([]);
  });

  it("names companies cheap enough for another look, five at most", () => {
    expect(lookAgainHeadline([])).toBeNull();
    expect(lookAgainHeadline([{ code: "ASX:ONE" }])).toBe("Cheap enough for another look: ASX:ONE. Claude passed over it at a higher price.");
    expect(lookAgainHeadline(["A", "B", "C", "D", "E", "F"].map((code) => ({ code })))).toBe("Cheap enough for another look: A, B, C, D, E and 1 more. Claude passed over them at a higher price.");
  });
});
