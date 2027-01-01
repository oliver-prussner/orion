import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { plainDate, toDecimal } from "@/core/finance";
import { ProviderError, type ShortPositionReport } from "@/core/marketdata";
import type { JobContext } from "../runner";
import { shareMoveEvents, shortPositionEvents, syncShortPositionsHandler } from "./sync-short-positions";

// Made-up report.
const report: ShortPositionReport = {
  tradeDate: plainDate("2027-02-03"),
  url: "https://download.asic.gov.au/short-selling/RR20270203-001-SSDailyAggShortPos.csv",
  positions: [
    { code: "AAA", product: "ALPHA LTD", reportedShort: toDecimal("100"), inIssue: toDecimal("1000"), percent: toDecimal("10.0") },
    { code: "BBB", product: "BETA LTD", reportedShort: toDecimal("25"), inIssue: toDecimal("1000"), percent: toDecimal("2.5") },
    { code: "CCC", product: "GAMMA LTD", reportedShort: toDecimal("31"), inIssue: toDecimal("1000"), percent: toDecimal("3.1") },
  ],
};
const targets = [
  { securityId: "id-AAA", ticker: "AAA" },
  { securityId: "id-BBB", ticker: "BBB" },
  { securityId: "id-CCC", ticker: "CCC" },
  { securityId: "id-ZZZ", ticker: "ZZZ" },
];

describe("shortPositionEvents", () => {
  it("records first sightings and big enough changes only", () => {
    const events = shortPositionEvents(report, targets, new Map([["id-BBB", "2.2"], ["id-CCC", "1.9"]]));
    expect(events.map((e) => e.externalId)).toEqual(["2027-02-03:AAA", "2027-02-03:CCC"]);
    expect(events[0]).toMatchObject({ kind: "short_position", category: "ownership", materiality: "material", title: "Short position 10.00% of shares", securityIds: ["id-AAA"] });
    expect(events[1]).toMatchObject({ materiality: "notable", title: "Short position up to 3.10% of shares (from 1.90%)" });
    expect(events[1]!.details).toMatchObject({ percent: "3.1", previousPercent: "1.9", changePoints: "1.2" });
  });
});

describe("shareMoveEvents (D-182)", () => {
  const of = (tradeDate: string, counts: [string, string][]): ShortPositionReport => ({ ...report, tradeDate: plainDate(tradeDate), positions: counts.map(([code, n]) => ({ code, product: `${code} LTD ORDINARY`, reportedShort: toDecimal("1"), inIssue: toDecimal(n), percent: toDecimal("0.1") })) });
  it("says what changed, and keeps the count for the next day", () => {
    const events = shareMoveEvents(of("2027-02-03", [["AAA", "112300000"], ["BBB", "97000000"], ["CCC", "1000000000"]]), of("2026-12-31", [["AAA", "100000000"], ["BBB", "100000000"], ["CCC", "100000000"]]), targets, new Map());
    expect(events.map((e) => [e.title, e.materiality, e.externalId])).toEqual([
      ["Shares on the ASX up 12.3% to 112.3 million since 31 December: new shares were issued", "material", "shares:AAA:112300000"],
      ["Shares on the ASX down 3.0% to 97.0 million since 31 December: shares were cancelled, as after a buy-back", "notable", "shares:BBB:97000000"],
      ["Shares on the ASX up 900.0% to 1000.0 million since 31 December: a share split by the look of it", "material", "shares:CCC:1000000000"],
    ]);
    expect(events[0]).toMatchObject({ kind: "public_record", category: "capital", securityIds: ["id-AAA"], details: { shares: "112300000", sharesBefore: "100000000" } });
  });
});

describe("syncShortPositionsHandler", () => {
  const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
  const syncTargets = async () => targets.map((t) => ({ ...t, exchangeCode: "ASX", symbol: null, held: true, latestAnnualPeriodEnd: null, lastRetrievedAt: null }));

  it("compares with the last recorded day and ignores a same-day row", async () => {
    const recorded: ProviderEvent[][] = [];
    const handler = syncShortPositionsHandler({
      now: () => new Date("2027-02-08T00:00:00Z"),
      statements: { syncTargets },
      fetchLatest: async () => ({ data: report, provider: "asic-short-selling", retrievedAt: new Date(), licence: "redistributable", raw: { request: "", contentType: "", body: "" } }),
      events: {
        latestBySecurity: async () =>
          new Map([
            ["id-AAA", { occurredOn: plainDate("2027-01-30"), details: { percent: "9.5" } }],
            ["id-BBB", { occurredOn: plainDate("2027-02-03"), details: { percent: "2.5" } }],
          ]),
        record: async (_source, items) => {
          recorded.push([...items]);
          return items.length;
        },
      },
    });
    const result = await handler(ctx);
    expect(result).toMatchObject({ status: "stored", tradeDate: "2027-02-03", added: 3 });
    // AAA crosses 10% (material); BBB's same-day row is ignored, so it counts as a first sighting (stored once by id); CCC is new.
    expect(recorded[0]!.map((e) => e.externalId)).toEqual(["2027-02-03:AAA", "2027-02-03:BBB", "2027-02-03:CCC"]);
  });

  it("skips without ASX securities and reports provider failures", async () => {
    const none = syncShortPositionsHandler({ statements: { syncTargets: async () => [] }, fetchLatest: async () => null, events: { record: async () => 0, latestBySecurity: async () => new Map() } });
    expect(await none(ctx)).toMatchObject({ status: "skipped" });
    const failing = syncShortPositionsHandler({
      statements: { syncTargets },
      fetchLatest: async () => {
        throw new ProviderError("asic-short-selling", "unavailable", "down");
      },
      events: { record: async () => 0, latestBySecurity: async () => new Map() },
    });
    expect(await failing(ctx)).toEqual({ status: "failed", reason: "unavailable" });
  });
});
