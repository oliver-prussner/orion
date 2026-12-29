import { beforeEach, describe, expect, it } from "vitest";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { providerResponsesRepository } from "@/core/db/repositories/provider-responses";
import { universeRepository } from "@/core/db/repositories/universe";
import { toDecimal } from "@/core/finance";
import { createJobRunner, isFirstSaturday, SYNC_UNIVERSE_JOB, syncUniverseHandler, type UniverseSource } from "@/core/jobs";
import { ProviderError, secFrameKey, type SecFrame } from "@/core/marketdata";
import { plainDate } from "@/core/finance";
import { universeCompanyFigures } from "@/core/research/universe";
import { createTestDatabase } from "./test-database";

// Made-up filers and figures.
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
beforeEach(async () => {
  ({ db } = await createTestDatabase());
});

const result = <T>(data: T) => ({ data, provider: "sec-edgar", licence: "public" as const, retrievedAt: new Date("2026-12-05T00:00:00Z"), raw: { request: "", contentType: "application/json", body: "" } });

function source(values: Record<string, string>, failing: string[] = []): UniverseSource {
  return {
    listings: async () => result([
      { cik: "1", name: "Example Widgets Inc.", ticker: "EXW", exchange: "Nasdaq" },
      { cik: "1", name: "Example Widgets Inc.", ticker: "EXW-B", exchange: "Nasdaq" },
    ]),
    frame: async (concept, unit, period) => {
      if (failing.includes(`${concept} ${period}`)) throw new ProviderError("sec-edgar", "unavailable", "down");
      // The real source keeps every response it receives in the raw store.
      const requestKey = secFrameKey(concept, unit, period);
      await providerResponsesRepository(db).save({ provider: "sec-edgar", licence: "public", requestKey, request: requestKey, contentType: "application/json", body: `{"key":"${requestKey}"}`, retrievedAt: new Date("2026-12-05T00:00:00Z") });
      const value = values[`${concept} ${period}`];
      const end = period.startsWith("CY2024") ? "2024-12-31" : "2025-12-31";
      const rows: SecFrame["rows"] = value
        ? [
            { cik: "1", entityName: "Example Widgets Inc.", accession: "0000000001-26-000001", end, value: toDecimal(value) },
            { cik: "22", entityName: "Unlisted Co", accession: "0000000022-26-000001", end, value: toDecimal("1") },
          ]
        : [];
      return result({ concept, unit: "USD", period, rows });
    },
  };
}

const VALUES = {
  "Revenues CY2024": "100",
  "Revenues CY2025": "120",
  "NetIncomeLoss CY2025": "12",
  "StockholdersEquity CY2024Q4I": "50",
  "StockholdersEquity CY2025Q4I": "70",
};

async function run(src: UniverseSource, day = "2026-12-05") {
  const jobs = jobsRepository(db);
  const handler = syncUniverseHandler({ source: () => src, universe: universeRepository(db), now: () => new Date(`${day}T00:00:00Z`) });
  await jobs.enqueue({ type: SYNC_UNIVERSE_JOB, idempotencyKey: `u:${day}:${Math.random()}`, payload: { day } });
  const runner = createJobRunner({ repo: jobs, handlers: { [SYNC_UNIVERSE_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + 1000) });
  return runner.runOnce();
}

describe("sync-universe", () => {
  it("runs on the first Saturday of the month only", () => {
    expect(isFirstSaturday(plainDate("2026-12-05"))).toBe(true);
    expect(isFirstSaturday(plainDate("2026-12-12"))).toBe(false);
    expect(isFirstSaturday(plainDate("2026-12-06"))).toBe(false);
  });

  it("stores listings and the last two years' figures, and reruns add nothing", async () => {
    const first = await run(source(VALUES));
    expect(first).toMatchObject({ status: "succeeded" });
    const repo = universeRepository(db);
    expect(await repo.companies()).toEqual([
      { cik: "1", name: "Example Widgets Inc.", ticker: "EXW", exchange: "Nasdaq" },
      { cik: "22", name: "Unlisted Co", ticker: null, exchange: null },
    ]);
    const figures = await repo.figures(["CY2024", "CY2025", "CY2024Q4I", "CY2025Q4I"]);
    const mine = universeCompanyFigures("1", figures.filter((f) => f.cik === "1"), [2024, 2025]);
    expect(mine.ratios.find((r) => r.metric === "return_on_equity" && r.fiscalPeriod === "CY2025")?.value?.toString()).toBe("0.2");
    expect(mine.ratios.find((r) => r.metric === "revenue_growth" && r.fiscalPeriod === "CY2025")?.value?.toString()).toBe("0.2");

    await run(source(VALUES), "2027-01-02");
    expect((await repo.figures(["CY2025"])).filter((f) => f.cik === "1")).toHaveLength(2);
  });

  it("reports a failed frame and keeps the others", async () => {
    const outcome = await run(source(VALUES, ["Revenues CY2025"]));
    expect(outcome).toMatchObject({ status: "succeeded" });
    const figures = await universeRepository(db).figures(["CY2025"]);
    expect(figures.find((f) => f.concept === "Revenues")).toBeUndefined();
    expect(figures.find((f) => f.concept === "NetIncomeLoss" && f.cik === "1")?.value.toString()).toBe("12");
  });

  it("reads the ticker list and any frame it has never read on any day, then waits for the first Saturday", async () => {
    const repo = universeRepository(db);
    // Figures loaded first from SEC's quarterly data sets: a name but no ticker, and one revenue tag of the two filed.
    await repo.ensureCompanies([{ cik: "1", name: "EXAMPLE WIDGETS INC" }], new Date("2026-12-24T00:00:00Z"));
    const contract = "RevenueFromContractWithCustomerExcludingAssessedTax";
    await repo.saveFiledFigures([{ cik: "1", metric: "revenue", concept: contract, period: "CY2025", periodEnd: "2025-12-31", value: "90", accession: "0000000001-26-000001", filedOn: "2026-02-20" }], new Date("2026-12-24T00:00:00Z"));
    expect(await repo.hasListings()).toBe(false);
    const down = "PaymentsToAcquireProductiveAssets CY2025";
    expect(await run(source(VALUES, [down]), "2026-12-29")).toMatchObject({ status: "succeeded" });
    expect(await repo.hasListings()).toBe(true);
    expect((await repo.company("1"))?.ticker).toBe("EXW");
    // The same filing's other revenue tag is kept beside the first.
    const revenue = (await repo.figures(["CY2025"])).filter((f) => f.cik === "1" && f.metric === "revenue");
    expect(revenue.map((f) => `${f.concept} ${f.value}`).sort()).toEqual([`${contract} 90`, "Revenues 120"]);
    // From then on everything waits for the first Saturday, but for the frame that failed.
    let calls = 0;
    const read: string[] = [];
    const later = source({ ...VALUES, [down]: "9" });
    const counting: UniverseSource = {
      listings: () => ((calls += 1), later.listings()),
      frame: (concept, unit, period) => (read.push(`${concept} ${period}`), later.frame(concept, unit, period)),
    };
    await run(counting, "2026-12-30");
    expect(calls).toBe(0);
    expect(read).toEqual([down]);
    expect((await repo.figures(["CY2025"])).find((f) => f.cik === "1" && `${f.concept} ${f.period}` === down)?.value.toString()).toBe("9");
    await run(counting, "2026-12-31");
    expect(read).toEqual([down]);
  });

  it("carries on where it stopped when a run is cut off", async () => {
    const jobs = jobsRepository(db);
    const read: string[] = [];
    let cutOff = true;
    const base = source(VALUES);
    const src: UniverseSource = {
      ...base,
      frame: async (concept, unit, period) => {
        if (cutOff && read.length === 3) throw new Error("cut off");
        read.push(`${concept} ${period}`);
        return base.frame(concept, unit, period);
      },
    };
    const handler = syncUniverseHandler({ source: () => src, universe: universeRepository(db), now: () => new Date("2026-12-05T00:00:00Z") });
    await jobs.enqueue({ type: SYNC_UNIVERSE_JOB, idempotencyKey: "cut", payload: { day: "2026-12-05" } });
    const at = (ms: number) => createJobRunner({ repo: jobs, handlers: { [SYNC_UNIVERSE_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + ms) });
    expect(await at(1000).runOnce()).toMatchObject({ status: "retrying" });
    cutOff = false;
    expect(await at(3_600_000).runOnce()).toMatchObject({ status: "succeeded" });
    // Nothing downloaded twice.
    expect(new Set(read).size).toBe(read.length);
  });

  it("reads what was known at a date", async () => {
    await run(source(VALUES));
    expect(await universeRepository(db).figures(["CY2025"], new Date("2026-12-01T00:00:00Z"))).toEqual([]);
  });
});
