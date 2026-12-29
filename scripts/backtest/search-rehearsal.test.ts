/**
 * Runs the morning search for new companies from start to finish on real SEC
 * data and an empty in-memory database: the figures, the ranking, then the
 * yearly accounts of the companies found. Shows before the real run whether
 * SEC still answers as expected, how long each step takes against the
 * hosting time limit, and which lines the accounts lack. Skipped in normal
 * test runs; the "Backtest" workflow, part "search", runs it by hand. The log
 * is public: it prints counts and times only, never a company.
 */
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { dateInTimeZone, STANDARD_LINES } from "@/core/finance";
import { createJobHandlers, createJobRunner, SYNC_STATEMENTS_JOB, SYNC_UNIVERSE_JOB } from "@/core/jobs";
import { RANK_UNIVERSE_JOB } from "@/core/jobs/handlers/rank-universe";
import { createTestDatabase, createUser } from "../../tests/integration/db/test-database";

const USER = "11111111-1111-4111-8111-111111111111";

describe.skipIf(!process.env.RUN_SEARCH_REHEARSAL)("search rehearsal (SEC data)", () => {
  it("finds companies and stores their accounts", { timeout: 1_200_000 }, async () => {
    const { client, db } = await createTestDatabase();
    await createUser(client, USER, "rehearsal@example.com");
    const jobs = jobsRepository(db);
    const runner = createJobRunner({ repo: jobs, handlers: createJobHandlers(db), worker: "rehearsal" });
    const day = dateInTimeZone(new Date(), "Australia/Sydney");

    const run = async (type: string): Promise<Record<string, unknown>> => {
      const { job } = await jobs.enqueue({ type, idempotencyKey: `${type}:${day}`, payload: { day } });
      const started = Date.now();
      const outcome = await runner.runOnce();
      const seconds = ((Date.now() - started) / 1000).toFixed(0);
      const status = outcome.status === "idle" ? "idle" : `${outcome.status}${outcome.error ? ` (${outcome.error})` : ""}`;
      console.log(`${type}: ${status} in ${seconds} s`);
      expect(outcome.status).toBe("succeeded");
      return (await jobs.get(job.id))?.result as Record<string, unknown>;
    };

    const sync = await run(SYNC_UNIVERSE_JOB);
    for (const [frame, r] of Object.entries(sync.frames as Record<string, { rows?: number; failed?: string }>)) console.log(`  ${frame}: ${r.failed ?? `${r.rows} rows`}`);
    const { prescreened, listed, turning, wrongIndustry, recorded, opened } = await run(RANK_UNIVERSE_JOB);
    console.log(`  ${JSON.stringify({ prescreened, listed, turning, wrongIndustry, recorded, opened })}`);

    const accounts = await run(SYNC_STATEMENTS_JOB);
    const outcomes = Object.values(accounts.results as Record<string, { status: string; reason?: string; detail?: string; statements?: unknown }>);
    console.log(`  ${outcomes.length} companies asked for; ${(accounts.notListedBySec as string[]).length} not on SEC's list`);
    for (const o of outcomes.filter((x) => x.status !== "stored")) console.log(`  ${o.status}: ${o.detail?.replace(/CIK\d+/g, "CIK…")}`);
    // Companies without accounts: which reports SEC's facts come from (forms and counts only).
    const without = await db.execute<{ symbol: string }>(sql`select i.symbol from security_identifiers i where i.provider = 'sec-edgar' and not exists (select 1 from financial_reports r where r.security_id = i.security_id)`).catch(() => null);
    for (const { symbol } of without?.rows ?? []) {
      const [raw] = (await db.execute<{ body: string }>(sql`select body from provider_responses where request_key = ${`companyfacts/${symbol}`} limit 1`)).rows;
      if (!raw) continue;
      const facts = (JSON.parse(raw.body) as { facts: Record<string, Record<string, { units: Record<string, { form: string; fp: string | null; start?: string; end: string }[]> }>> }).facts;
      const forms = new Map<string, number>();
      for (const f of Object.values(facts["us-gaap"]?.NetIncomeLoss?.units ?? {}).flat()) forms.set(`${f.form} ${f.fp}`, (forms.get(`${f.form} ${f.fp}`) ?? 0) + 1);
      console.log(`  without accounts: ${Object.entries(facts).map(([k, v]) => `${k} ${Object.keys(v).length} tags`).join(", ")}; net income in ${[...forms].map(([k, n]) => `${k}: ${n}`).join(", ") || "none"}`);
    }
    const reports = await db.execute<{ years: number; companies: number }>(sql`select years, count(*)::int companies from (select security_id, count(distinct period_end)::int years from financial_reports where superseded_at is null group by 1) x group by 1 order by 1`);
    for (const r of reports.rows) console.log(`  ${r.companies} companies with ${r.years} years of accounts`);
    const lines = await db.execute<{ code: string; companies: number }>(sql`
      with newest as (select security_id, max(period_end) period_end from financial_reports where superseded_at is null group by 1)
      select l.code, count(distinct r.security_id)::int companies
      from newest n join financial_reports r on r.security_id = n.security_id and r.period_end = n.period_end and r.superseded_at is null
      join financial_line_items l on l.report_id = r.id where l.code is not null group by 1`);
    const have = new Map(lines.rows.map((r) => [r.code, r.companies]));
    console.log(`  Newest year, companies with each line: ${STANDARD_LINES.map((l) => `${l.code} ${have.get(l.code) ?? 0}`).join(", ")}`);
    expect(Number(opened)).toBeGreaterThan(0);
  });
});
