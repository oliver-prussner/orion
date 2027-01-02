import { describe, expect, it } from "vitest";
import type { OrionEvent } from "@/core/db/repositories/events";
import type { TimelineRows } from "@/core/db/repositories/timeline";
import { plainDate, toDecimal } from "@/core/finance";
import { buildTimeline, labelCounts, labelOfCategory, newSince, sinceSummary } from "./timeline";

// Made-up company and records.
const S = "sec-1";
const empty: TimelineRows = { scores: [], valuations: [], theses: [], thesisChecks: [], claimReviews: [], promises: [], research: [] };
const event = (id: string, over: Partial<OrionEvent>): OrionEvent => ({
  id,
  kind: "announcement",
  category: "other",
  occurredOn: plainDate("2026-11-02"),
  publishedAt: null,
  retrievedAt: new Date("2026-11-02T08:00:00Z"),
  title: "Example",
  materiality: "routine" as OrionEvent["materiality"],
  status: "active",
  source: "financial-filings",
  sourceDescription: null,
  url: null,
  details: {},
  manual: false,
  securities: [{ id: S, ticker: "EXA", name: "Example", exchangeCode: "ASX" }],
  ...over,
});

describe("labelOfCategory", () => {
  it("coarsens the eight evidence categories to four labels", () => {
    expect(["verified_fact", "company_reported", "company_guidance", "analyst_consensus", "orion_assumption", "analytical_inference", "external_opinion", "speculation"].map(labelOfCategory)).toEqual([
      "fact",
      "fact",
      "guidance",
      "estimate",
      "estimate",
      "estimate",
      "speculation",
      "speculation",
    ]);
  });
});

describe("buildTimeline", () => {
  const rows: TimelineRows = {
    ...empty,
    scores: [{ id: "q1", securityId: S, kind: "quality", asOf: "2026-11-03", total: "62.0", previousTotal: "55.0", grade: "B", createdAt: new Date("2026-11-03T01:00:00Z") }],
    valuations: [
      { id: "v2", securityId: S, versionNumber: 2, method: "dcf", asOf: "2026-11-01", currency: "AUD", baseValuePerShare: "1.20", previousBase: "1.05", changeSummary: "New costs.", createdAt: new Date("2026-11-01T05:00:00Z") },
    ],
  };
  const events = [
    event("e1", { title: "Quarterly report", materiality: "material" as OrionEvent["materiality"] }),
    event("e2", { kind: "shared_link", title: "Broker note", manual: true, sourceDescription: "Example newsletter", occurredOn: plainDate("2026-10-30"), retrievedAt: new Date("2026-10-30T08:00:00Z") }),
    event("e3", { category: "guidance", title: "FY27 guidance", occurredOn: plainDate("2026-10-29"), retrievedAt: new Date("2026-10-29T08:00:00Z") }),
    event("e4", { status: "withdrawn", title: "Withdrawn" }),
    event("e5", { kind: "insider_trade", title: "Director sold", source: "sec-edgar", details: { form: "4" }, occurredOn: plainDate("2026-10-28"), retrievedAt: new Date("2026-10-28T08:00:00Z") }),
  ];

  it("shows valuations to the cent, not every stored digit", () => {
    const long = { ...rows, valuations: [{ ...rows.valuations[0]!, baseValuePerShare: "12.3456789012345678901234567890123456789", previousBase: "10.0049999999999999999999999999999999999" }] };
    const item = buildTimeline([], long, [S]).find((i) => i.kind === "valuation");
    expect(item?.title).toBe("Your valuation: $12.35 a share (base case), was $10.00");
    const same = { ...rows, valuations: [{ ...rows.valuations[0]!, baseValuePerShare: "1.2", previousBase: "1.20" }] };
    expect(buildTimeline([], same, [S]).find((i) => i.kind === "valuation")?.title).toBe("Your valuation: $1.20 a share (base case)");
  });

  it("labels and sources each item and lists newest first", () => {
    const items = buildTimeline(events, rows, [S]);
    expect(items.map((i) => [i.date, i.title, i.label, i.source])).toEqual([
      ["2026-11-03", "Quality score 62.0 (was 55.0)", "estimate", "Orion score run"],
      ["2026-11-02", "Quarterly report", "fact", "ASX, via FinancialFilings"],
      ["2026-11-01", "Your valuation: $1.20 a share (base case), was $1.05", "estimate", "Valuation version 2 (discounted cash flow)"],
      ["2026-10-30", "Shared link: Broker note", "speculation", "Example newsletter"],
      ["2026-10-29", "FY27 guidance", "guidance", "ASX, via FinancialFilings"],
      ["2026-10-28", "Director sold", "fact", "SEC EDGAR, form 4"],
    ]);
    expect(items.find((i) => i.title.includes("Quarterly"))!.important).toBe(true);
    expect(buildTimeline(events, rows, ["other"])).toEqual([]);
  });

  it("finds what is new since the timeline was read and summarises it", () => {
    const items = buildTimeline(events, rows, [S]);
    const fresh = newSince(items, new Date("2026-11-01T12:00:00Z"));
    expect(fresh.map((i) => i.id)).toEqual(["score:q1", "event:e1"]);
    expect(newSince(items, null)).toHaveLength(items.length);
    // A promise kept last week is news; one from last year that Orion only now wrote down is not.
    const recordedAt = new Date("2026-11-02T00:00:00Z");
    const promise = (date: string) => ({ ...items[0]!, id: date, kind: "promise" as const, date, recordedAt });
    expect(newSince([promise("2026-10-28"), promise("2025-10-28")], new Date("2026-11-01T00:00:00Z")).map((i) => i.id)).toEqual(["2026-10-28"]);
    const s = sinceSummary(fresh, 1);
    expect([s.total, s.happened, s.highlights.map((h) => h.id), labelCounts(s.byLabel)]).toEqual([2, 1, ["event:e1"], "1 fact, 1 estimate"]);
    // What happened comes before Orion's own, newer score even when it is not marked important.
    expect(sinceSummary(fresh.map((i) => ({ ...i, important: false })), 1).highlights.map((h) => h.id)).toEqual(["event:e1"]);
    expect(labelCounts({ fact: 2, guidance: 1, estimate: 0, speculation: 3 })).toBe("2 facts, 1 guidance item, 3 speculative items");
  });

  it("puts a stranger's filing that names the company after what happened to it", () => {
    const fresh = buildTimeline([event("m", { source: "sec-mentions", title: "Example Inc. names ABC in a US filing" }), event("n", { title: "Made-up news", occurredOn: "2026-10-01" as OrionEvent["occurredOn"] })], empty, [S]).map((i) => ({ ...i, important: false }));
    const s = sinceSummary(fresh);
    expect([s.total, s.happened, s.highlights.map((h) => h.id)]).toEqual([2, 1, ["event:n", "event:m"]]);
  });

  it("keeps one score a day and sets paperwork apart", () => {
    const score = (id: string, asOf: string, total: string, previousTotal: string | null, at: string) => ({ id, securityId: S, kind: "opportunity" as const, asOf, total, previousTotal, grade: "B", createdAt: new Date(at) });
    const scores = [score("s3", "2026-11-04", "37.0", "33.3", "2026-11-04T09:00:00Z"), score("s2", "2026-11-04", "33.3", "30.0", "2026-11-04T01:00:00Z"), score("s1", "2026-11-03", "30.0", null, "2026-11-03T01:00:00Z")];
    expect(buildTimeline([], { ...empty, scores }, [S]).map((i) => i.title)).toEqual(["Opportunity score 37.0 (was 30.0)", "Opportunity score 30.0"]);

    const info = "info" as OrionEvent["materiality"];
    const items = buildTimeline(
      [
        event("a", { kind: "insider_trade", source: "sec-edgar", details: { form: "4" }, materiality: info, title: "4: Doe Jane (director) grant, option exercise or tax withholding only" }),
        event("b", { kind: "insider_trade", source: "sec-edgar", details: { form: "4" }, materiality: info, title: "4: Doe Jane (director) sold 10 shares under a 10b5-1 plan" }),
        event("c", { materiality: info, title: "Cleansing Notice" }),
      ],
      empty,
      [S],
    );
    expect(items.filter((i) => i.routine).map((i) => i.id)).toEqual(["event:a", "event:c"]);
    expect(sinceSummary(items).total).toBe(1);
  });

  it("adds one-day price moves of 10% or more as facts, per currency", () => {
    const c = (date: string, close: string, currency = "AUD") => ({ securityId: S, date: plainDate(date), close: toDecimal(close), currency: currency as never, provider: "eodhd" });
    // 1.00 -> 1.12 (+12%), 1.12 -> 1.10 (-1.8%), 1.10 -> 0.88 (-20%), then a currency change is skipped.
    const items = buildTimeline([], empty, [S], [c("2026-11-04", "1.12"), c("2026-11-03", "1.00"), c("2026-11-05", "1.10"), c("2026-11-06", "0.88"), c("2026-11-07", "5", "USD")]);
    expect(items.map((i) => [i.date, i.title, i.label, i.source, i.important])).toEqual([
      ["2026-11-06", "Price down 20.0% in a day, from $1.10 to $0.88", "fact", "Daily closing prices (EODHD)", true],
      ["2026-11-04", "Price up 12.0% in a day, from $1.00 to $1.12", "fact", "Daily closing prices (EODHD)", false],
    ]);
  });
});
