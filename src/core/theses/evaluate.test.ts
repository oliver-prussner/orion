import { describe, expect, it } from "vitest";
import { plainDate, toDecimal as d, type StatementInput } from "@/core/finance";
import { evaluateThesesHandler } from "@/core/jobs/handlers/evaluate-theses";
import type { JobContext } from "@/core/jobs/runner";
import { changed, evaluatePillars, latestMetricValues } from "./evaluate";
import type { ThesisPillar } from "./structure";

// Made-up company: FY2024 revenue 100, operating income 12; FY2025 revenue 120, operating income 21.
// Operating margin FY2025 = 21 / 120 = 0.175; revenue growth = 120 / 100 - 1 = 0.2.
const income = (fy: string, end: string, revenue: number, operating: number): StatementInput & { provider: string; retrievedAt: Date } => ({
  provider: "sec-edgar",
  retrievedAt: new Date("2025-09-01T00:00:00Z"),
  type: "income",
  fiscalPeriod: fy,
  periodEnd: plainDate(end),
  periodLength: "annual",
  currency: "AUD",
  unit: d(1),
  lineItems: [
    { code: "revenue", value: d(revenue) },
    { code: "operating_income", value: d(operating) },
  ],
});
const statements = [income("FY2024", "2024-06-30", 100, 12), income("FY2025", "2025-06-30", 120, 21)];
const pillars: ThesisPillar[] = [
  {
    title: "Margins expand",
    killCriteria: "Margin below 15%",
    indicators: [
      { key: "00000000-0000-4000-8000-000000000011", kind: "metric", label: "Operating margin", metric: "operating_margin", comparator: "at_least", threshold: "0.15" },
      { key: "00000000-0000-4000-8000-000000000012", kind: "metric", label: "Growth", metric: "revenue_growth", comparator: "at_least", threshold: "0.25" },
      { key: "00000000-0000-4000-8000-000000000013", kind: "manual", label: "Contracts" },
    ],
  },
  { title: "Price", killCriteria: "k", indicators: [{ key: "00000000-0000-4000-8000-000000000021", kind: "metric", label: "Below 5", metric: "price", comparator: "at_most", threshold: "5" }] },
];

describe("thesis evaluation (#191)", () => {
  const values = latestMetricValues(statements, { value: d("4.50"), date: "2025-09-01" });

  it("uses the newest fiscal year and the latest close", () => {
    expect([values.get("operating_margin")!.value!.toString(), values.get("operating_margin")!.period]).toEqual(["0.175", "FY2025"]);
    expect(values.get("revenue_growth")!.value!.toString()).toBe("0.2");
    expect(values.get("price")).toMatchObject({ period: "2025-09-01", source: "prices" });
  });

  it("evaluates metric indicators only", () => {
    expect(evaluatePillars(pillars, values).map((r) => [r.indicatorKey, r.status, r.period])).toEqual([
      ["00000000-0000-4000-8000-000000000011", "pass", "FY2025"],
      ["00000000-0000-4000-8000-000000000012", "fail", "FY2025"],
      ["00000000-0000-4000-8000-000000000021", "pass", "2025-09-01"],
    ]);
    expect(evaluatePillars(pillars, new Map()).map((r) => r.status)).toEqual(["unknown", "unknown", "unknown"]);
  });

  it("records only what is new; a price only when its status changes", () => {
    const [margin, , price] = evaluatePillars(pillars, values);
    expect(changed(margin!, undefined)).toBe(true);
    expect(changed(margin!, { status: "pass", value: "0.1750", period: "FY2025" })).toBe(false);
    expect(changed(margin!, { status: "pass", value: "0.17", period: "FY2025" })).toBe(true);
    expect(changed(price!, { status: "pass", value: "4.40", period: "2025-08-29" })).toBe(false);
    expect(changed(price!, { status: "fail", value: "5.10", period: "2025-08-29" })).toBe(true);
  });

  it("job: records changed checks per thesis", async () => {
    const recorded: unknown[] = [];
    const handler = evaluateThesesHandler({
      targets: async () => [{ userId: "u", thesisId: "t", securityId: "s", pillars }],
      checksFor: () => ({
        latest: async () => new Map([["t", new Map([["00000000-0000-4000-8000-000000000011", { status: "pass", value: "0.175", period: "FY2025" }]])]]) as never,
        record: async (checks) => {
          recorded.push(...checks);
          return [];
        },
      }),
      statements: { listForSecurity: async () => statements as never },
      prices: { latestCloses: async () => new Map([["s", { securityId: "s", date: plainDate("2025-09-01"), close: d("4.5"), currency: "AUD", provider: "test" }]]) as never },
    });
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    expect(await handler(ctx)).toEqual({ theses: 1, recorded: 2 });
    expect(recorded.map((c) => (c as { indicatorKey: string }).indicatorKey)).toEqual(["00000000-0000-4000-8000-000000000012", "00000000-0000-4000-8000-000000000021"]);
  });

  it("job: a short position indicator reads the newest ASIC short position event", async () => {
    const recorded: { indicatorKey: string; status: string; value: string | null; source: string }[] = [];
    const shortPillars = [
      { title: "No crowded short", killCriteria: "k", indicators: [{ key: "00000000-0000-4000-8000-000000000011", kind: "metric" as const, label: "Short at most 10%", metric: "short_interest", comparator: "at_most" as const, threshold: "10" }] },
    ];
    const handler = evaluateThesesHandler({
      targets: async () => [{ userId: "u", thesisId: "t", securityId: "s", pillars: shortPillars }],
      checksFor: () => ({
        latest: async () => new Map() as never,
        record: async (checks) => {
          recorded.push(...(checks as never[]));
          return [];
        },
      }),
      statements: { listForSecurity: async () => [] as never },
      prices: { latestCloses: async () => new Map() as never },
      events: { latestBySecurity: async () => new Map([["s", { occurredOn: plainDate("2027-02-03"), details: { percent: "12.92" } }]]) },
    });
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    await handler(ctx);
    expect(recorded).toEqual([expect.objectContaining({ indicatorKey: "00000000-0000-4000-8000-000000000011", status: "fail", value: "12.92", source: "events", period: "2027-02-03" })]);
  });

  it("job: a promises-kept indicator reads the management credibility ledger (#254)", async () => {
    const recorded: { indicatorKey: string; status: string; value: string | null; source: string }[] = [];
    const pillars = [
      { title: "Management delivers", killCriteria: "k", indicators: [{ key: "00000000-0000-4000-8000-000000000031", kind: "metric" as const, label: "Promises kept at least 60%", metric: "management_hit_rate", comparator: "at_least" as const, threshold: "60" }] },
    ];
    const handler = evaluateThesesHandler({
      targets: async () => [{ userId: "u", thesisId: "t", securityId: "s", pillars }],
      checksFor: () => ({
        latest: async () => new Map() as never,
        record: async (checks) => {
          recorded.push(...(checks as never[]));
          return [];
        },
      }),
      statements: { listForSecurity: async () => [] as never },
      prices: { latestCloses: async () => new Map() as never },
      credibilityFor: () => ({ scores: async () => new Map([["s", { hitRatePercent: d("50") } as never]]) }),
      today: () => plainDate("2027-02-10"),
    });
    const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
    await handler(ctx);
    expect(recorded).toEqual([expect.objectContaining({ indicatorKey: "00000000-0000-4000-8000-000000000031", status: "fail", value: "50", source: "ledger", period: "2027-02-10" })]);
  });
});
