import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { corporateActionsRepository } from "@/core/db/repositories/corporate-actions";
import { dataQualityRepository } from "@/core/db/repositories/data-quality";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { pricesRepository } from "@/core/db/repositories/prices";
import { currency, plainDate, toDecimal as d } from "@/core/finance";
import { CHECK_DATA_QUALITY_JOB, checkDataQualityHandler, createJobRunner } from "@/core/jobs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and figures.
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids = new Map<string, string>();
const source = { provider: "test", licence: "public" as const, retrievedAt: new Date("2026-12-18T00:00:00Z") };
const bar = (date: string, close: string) => ({ date: plainDate(date), open: null, high: null, low: null, close: d(close), adjustedClose: null, volume: null, currency: currency("AUD") });

beforeEach(async () => {
  ({ client, db } = await createTestDatabase());
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select e.id, v.t, 'Test ' || v.t, 'stock', e.currency from exchanges e
     join (values ('ASX', 'JMP'), ('ASX', 'SPL'), ('NYSE', 'BAL')) v(x, t) on e.code = v.x
     returning id, ticker`,
  );
  for (const r of secs.rows) ids.set(r.ticker, r.id);
  const prices = pricesRepository(db);
  await prices.upsert(ids.get("JMP")!, [bar("2026-12-14", "10"), bar("2026-12-15", "4")], source);
  // A 4-for-1 split explains this drop.
  await prices.upsert(ids.get("SPL")!, [bar("2026-12-14", "40"), bar("2026-12-15", "10")], source);
  await corporateActionsRepository(db).upsert(ids.get("SPL")!, [{ type: "split", exDate: plainDate("2026-12-15"), from: d(1), to: d(4) }], source);
  await financialStatementsRepository(db).upsert(
    ids.get("BAL")!,
    [
      {
        type: "balance_sheet",
        fiscalPeriod: "FY2026",
        periodStart: plainDate("2025-07-01"),
        periodEnd: plainDate("2026-06-30"),
        periodLength: "annual",
        accountingStandard: "us_gaap",
        currency: currency("USD"),
        unit: d(1),
        lineItems: [
          { code: "total_assets", label: "Total assets", value: d(1000) },
          { code: "total_liabilities", label: "Total liabilities", value: d(500) },
          { code: "shareholders_equity", label: "Equity", value: d(300) },
        ],
      },
    ],
    source,
  );
});

function runner(now: Date) {
  const handler = checkDataQualityHandler({
    quality: dataQualityRepository(db),
    prices: pricesRepository(db),
    actions: corporateActionsRepository(db),
    statements: financialStatementsRepository(db),
    now: () => now,
  });
  const jobs = jobsRepository(db);
  return { jobs, run: createJobRunner({ repo: jobs, handlers: { [CHECK_DATA_QUALITY_JOB]: handler }, worker: "test", now: () => new Date(Date.now() + 1000) }) };
}

describe("check-data-quality job", () => {
  it("opens issues for an unexplained jump and an unbalanced sheet, then resolves fixed ones", async () => {
    const first = runner(new Date("2026-12-18T00:00:00Z"));
    const { job } = await first.jobs.enqueue({ type: CHECK_DATA_QUALITY_JOB, payload: { day: "2026-12-18" } });
    await first.run.runOnce();
    expect((await first.jobs.get(job.id))?.result).toMatchObject({ securities: 3, opened: 2, resolved: 0 });
    const open = await dataQualityRepository(db).openIssues();
    expect(open.map((i) => [i.ticker, i.check, i.subjectDate])).toEqual([
      ["BAL", "balance_sheet", "2026-06-30"],
      ["JMP", "price_jump", "2026-12-15"],
    ]);
    expect(await dataQualityRepository(db).openIssues([ids.get("JMP")!])).toHaveLength(1);

    // The provider corrects the bad close; the next run resolves the issue.
    await pricesRepository(db).upsert(ids.get("JMP")!, [bar("2026-12-15", "9.9")], { ...source, retrievedAt: new Date("2026-12-19T00:00:00Z") });
    const second = runner(new Date("2026-12-19T00:00:00Z"));
    const next = await second.jobs.enqueue({ type: CHECK_DATA_QUALITY_JOB, payload: { day: "2026-12-19" } });
    await second.run.runOnce();
    expect((await second.jobs.get(next.job.id))?.result).toMatchObject({ opened: 0, resolved: 1 });
    expect((await dataQualityRepository(db).openIssues()).map((i) => i.ticker)).toEqual(["BAL"]);
  });

  it("leaves out a company priced only because it was passed over, until someone follows it (D-170)", async () => {
    const user = "00000000-0000-4000-8000-0000000d9a01";
    await createUser(client, user, "quality-looks@example.com");
    await client.query(
      `insert into first_looks (user_id, exchange_code, ticker, company_name, looked_on, currency, price, price_date, verdict, reason, look_again_below)
       values ($1, 'ASX', 'JMP', 'Test JMP', '2026-12-10', 'AUD', '10', '2026-12-10', 'on_hold', 'Made-up reason.', '8')`,
      [user],
    );
    const quality = dataQualityRepository(db);
    expect([...(await quality.securitiesWithData())].sort()).toEqual([ids.get("SPL")!, ids.get("BAL")!].sort());
    await client.query("insert into research_reports (user_id, security_id) values ($1, $2)", [user, ids.get("JMP")!]);
    expect(await quality.securitiesWithData()).toContain(ids.get("JMP")!);
  });
});
