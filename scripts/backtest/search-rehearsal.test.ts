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
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { computeRatios, dateInTimeZone, lastFourQuarters, mergeStatements, qualityMetricInputs, quarterTrends, quarterTurn, STANDARD_LINES } from "@/core/finance";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { createJobHandlers, createJobRunner, SYNC_ROUGH_PRICES_JOB, SYNC_STATEMENTS_JOB, SYNC_UNIVERSE_JOB } from "@/core/jobs";
import { paddedCik } from "@/core/marketdata";
import { readWebPage } from "@/core/sources/web-page";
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
    // Rough prices and the reading list of cheap companies (D-156, D-157): counts and how full each column is.
    console.log(`  ${JSON.stringify(await run(SYNC_ROUGH_PRICES_JOB))}`);
    const started = Date.now();
    for (const upTo of [10, 14, 20]) {
      const answer = await runTool(ORION_TOOLS.find((t) => t.name === "list_cheap_companies")!, { db, userId: USER, origin: "https://orion.example", now: new Date() }, { upTo, limit: 100 });
      if (!answer.ok) throw new Error(JSON.stringify(answer));
      const { companies, checked, found, leftOut, figuresNotReadYet } = answer.result as { companies: Record<string, unknown>[] } & Record<string, unknown>;
      const filled = Object.fromEntries(["sharePay", "timesSpareCashThreeYears", "salesGrowth", "newestQuarterSalesGrowth", "shareCountChange", "operatingLeases", "cashIncludesRestricted", "listedSharesOwn", "maybeForeign"].map((k) => [k, companies.filter((c) => c[k] !== null && c[k] !== undefined).length]));
      console.log(`  cheap, up to ${upTo} times: ${JSON.stringify({ checked, found, leftOut, figuresNotReadYet, shown: companies.length, filled })}`);
      // Companies the list once got wrong: a split, two with a second kind of share, and one with a credit line (D-159).
      for (const c of companies.filter((x) => ["NYSE:MLI", "NASDAQ:RMR", "NASDAQ:SAMG", "NYSE:GCO"].includes(String(x.security)))) console.log(`    ${JSON.stringify(c)}`);
      console.log(`    balances by day: ${JSON.stringify(companies.reduce<Record<string, number>>((n, c) => ({ ...n, [String(c.cashAndLoansOn)]: (n[String(c.cashAndLoansOn)] ?? 0) + 1 }), {}))}`);
      expect(companies.length).toBeGreaterThan(0);
    }
    console.log(`  both lists in ${((Date.now() - started) / 1000).toFixed(0)} s`);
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
    const reports = await db.execute<{ years: number; companies: number }>(sql`select years, count(*)::int companies from (select security_id, count(distinct period_end)::int years from financial_reports where period_length = 'annual' and superseded_at is null group by 1) x group by 1 order by 1`);
    for (const r of reports.rows) console.log(`  ${r.companies} companies with ${r.years} years of accounts`);
    const lines = await db.execute<{ code: string; companies: number }>(sql`
      with newest as (select security_id, max(period_end) period_end from financial_reports where period_length = 'annual' and superseded_at is null group by 1)
      select l.code, count(distinct r.security_id)::int companies
      from newest n join financial_reports r on r.security_id = n.security_id and r.period_end = n.period_end and r.superseded_at is null
      join financial_line_items l on l.report_id = r.id where l.code is not null group by 1`);
    const have = new Map(lines.rows.map((r) => [r.code, r.companies]));
    console.log(`  Newest year, companies with each line: ${STANDARD_LINES.map((l) => `${l.code} ${have.get(l.code) ?? 0}`).join(", ")}`);

    // Companies without a borrowing or interest line in their newest year: which such tags their SEC facts hold for it.
    for (const [code, pattern] of [["interest_expense", /Interest(Expense|Paid|IncomeExpense|Costs)/], ["long_term_debt", /Debt|Notes(Payable|AndLoans)|LineOfCredit|Borrowings/], ["current_debt", /Debt|Notes(Payable|AndLoans)|LineOfCredit|Borrowings/]] as const) {
      const lacking = await db.execute<{ body: string; period_end: string }>(sql`
        with newest as (select security_id, max(period_end) period_end from financial_reports where period_length = 'annual' and superseded_at is null group by 1)
        select distinct on (n.security_id) p.body, n.period_end::text from newest n
        join security_identifiers i on i.security_id = n.security_id and i.provider = 'sec-edgar'
        join provider_responses p on p.request_key = 'companyfacts/' || i.symbol
        where not exists (select 1 from financial_reports r join financial_line_items l on l.report_id = r.id where r.security_id = n.security_id and r.period_end = n.period_end and r.superseded_at is null and l.code = ${code})`);
      const tags = new Map<string, number>();
      for (const { body, period_end } of lacking.rows) {
        const facts = (JSON.parse(body) as { facts: Record<string, Record<string, { units: Record<string, { end: string }[]> }>> }).facts["us-gaap"] ?? {};
        for (const [tag, f] of Object.entries(facts)) if (pattern.test(tag) && Object.values(f.units).flat().some((x) => x.end === period_end)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
      }
      console.log(`  ${lacking.rows.length} without ${code}; tags they do have: ${[...tags].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([t, n]) => `${t} ${n}`).join(", ") || "none"}`);
    }

    // Years among the last five with no borrowings at all: any sign of debt in the same SEC facts (balance, interest or cash flow tags that are not zero)?
    const noDebt = await db.execute<{ body: string; ends: string[] }>(sql`
      with years as (select security_id, period_end, row_number() over (partition by security_id order by period_end desc) n from (select distinct security_id, period_end from financial_reports where period_length = 'annual' and superseded_at is null and statement_type = 'balance_sheet') y),
      bare as (select y.security_id, array_agg(y.period_end::text order by y.period_end) ends from years y where n <= 5 and not exists (
        select 1 from financial_reports r join financial_line_items l on l.report_id = r.id where r.security_id = y.security_id and r.period_end = y.period_end and r.superseded_at is null and l.code in ('current_debt', 'long_term_debt')) group by 1)
      select distinct on (b.security_id) p.body, b.ends from bare b
      join security_identifiers i on i.security_id = b.security_id and i.provider = 'sec-edgar'
      join provider_responses p on p.request_key = 'companyfacts/' || i.symbol`);
    for (const { body, ends } of noDebt.rows) {
      const facts = (JSON.parse(body) as { facts: Record<string, Record<string, { units: Record<string, { end: string; val: number }[]> }>> }).facts["us-gaap"] ?? {};
      const signs = Object.entries(facts).filter(([tag, f]) => /Interest(Expense|Paid|CostsIncurred)|Debt|Notes(Payable|AndLoans)|LineOfCredit|Borrowings|CommercialPaper/.test(tag) && !/Securities|AvailableForSale|HeldToMaturity|Tax/.test(tag) && Object.values(f.units).flat().some((x) => ends.includes(x.end) && x.val !== 0)).map(([tag]) => tag);
      console.log(`  a company with ${ends.length} years without borrowings; signs of debt in them: ${signs.slice(0, 20).join(", ") || "none"}`);
    }

    // Which quality score figures those accounts can give (D-041), and why not where they cannot.
    const statements = financialStatementsRepository(db);
    const found = await statements.securitiesWithAnnualStatements();
    const given = new Map<string, number>();
    const gaps = new Map<string, number>();
    const roicGaps = new Map<string, number>();
    for (const id of found) {
      const periods = mergeStatements(await statements.listForSecurity(id, { periodLength: "annual" }));
      const r = qualityMetricInputs(periods, { knownAt: (end) => end, category: 2, source: "SEC" });
      const lastFive = new Set(periods.map((p) => p.periodEnd).sort().slice(-5));
      const reasons = new Set(computeRatios(periods).flatMap((x) => (x.metric === "roic" && x.reason && lastFive.has(x.fiscalPeriodEnd) ? [x.reason.replace(/FY\d{4}/g, "a year")] : [])));
      for (const why of reasons) roicGaps.set(why, (roicGaps.get(why) ?? 0) + 1);
      for (const key of Object.keys(r.inputs)) given.set(key, (given.get(key) ?? 0) + 1);
      for (const [key, why] of Object.entries(r.gaps)) gaps.set(`${key}: ${why.replace(/[FC]Y\d{4}/g, "a year")}`, (gaps.get(`${key}: ${why.replace(/[FC]Y\d{4}/g, "a year")}`) ?? 0) + 1);
    }
    console.log(`  Quality figures from the accounts, of ${found.length}: ${[...given].map(([k, n]) => `${k} ${n}`).join(", ")}`);
    for (const [why, n] of gaps) console.log(`  gap (${n}) ${why}`);
    for (const [why, n] of roicGaps) console.log(`  return on capital missing in one of the last five years (${n}) ${why}`);
    // Single quarters (D-109): how many each company has, how fresh, and how many fourth quarters could be worked out.
    const quarters = await Promise.all(found.map(async (id) => ({ stored: await statements.listForSecurity(id, { periodLength: "quarter" }), ...(await statements.listForSecurity(id).then((all) => ({ trends: quarterTrends(mergeStatements(all)), lastFour: lastFourQuarters(mergeStatements(all)) }))) })));
    const count = (pred: (q: (typeof quarters)[number]) => boolean) => quarters.filter(pred).length;
    console.log(`  quarters stored per company: ${quarters.map((q) => q.stored.length).sort((a, b) => a - b).join(", ")}; unlabelled ${quarters.flatMap((q) => q.stored).filter((s) => !/^Q\d FY\d{4}$/.test(s.fiscalPeriod)).length} of ${quarters.flatMap((q) => q.stored).length}`);
    console.log(`  newest quarter: growth known ${count((q) => !!q.trends.at(-1)?.revenueGrowth)}, margin change known ${count((q) => !!q.trends.at(-1)?.marginChange)}; fourth quarters worked out ${quarters.flatMap((q) => q.trends).filter((t) => t.derived).length}; turned ${JSON.stringify(quarters.flatMap((q) => quarterTurn(q.trends, day)?.direction ?? []))}`);
    const change = (key: "revenueChange" | "operatingChange") => quarters.flatMap((q) => q.lastFour?.[key]?.toFixed(2) ?? []).sort((a, b) => Number(a) - Number(b)).join(", ");
    console.log(`  last four quarters past the full year: ${count((q) => !!q.lastFour)}; sales change ${change("revenueChange")}; operating profit change ${change("operatingChange")}`);
    const odd = quarters.flatMap((q) =>
      q.trends.filter((t, i) => {
        const before = q.trends[i - 1]?.lines.revenue;
        if (!t.derived || !t.lines.revenue || !before?.gt(0)) return false;
        const ratio = t.lines.revenue.div(before);
        return ratio.lt(0.5) || ratio.gt(2);
      }),
    );
    // A worked-out quarter far from its neighbours means the year and the quarters were not counted the same way.
    console.log(`  worked-out sales under half or over double the quarter before: ${odd.length}`);
    // Can the page reader Claude's research uses (D-134) open real annual reports on sec.gov, and how long does it take?
    const filers = (await db.execute<{ symbol: string }>(sql`select symbol from security_identifiers where provider = 'sec-edgar' limit 3`)).rows;
    for (const { symbol } of filers) {
      const secUserAgent = process.env.SEC_USER_AGENT;
      const response = await fetch(`https://data.sec.gov/submissions/CIK${paddedCik(symbol)}.json`, { headers: { "user-agent": secUserAgent ?? "Orion (private, non-commercial research tool)" } });
      const { recent } = ((await response.json()) as { filings: { recent: Record<"form" | "accessionNumber" | "primaryDocument", string[]> } }).filings;
      const i = recent.form.findIndex((f) => f === "10-K" || f === "20-F");
      if (i === -1) continue;
      const started = Date.now();
      const url = `https://www.sec.gov/Archives/edgar/data/${Number(symbol)}/${recent.accessionNumber[i]!.replaceAll("-", "")}/${recent.primaryDocument[i]}`;
      const outcome = await readWebPage(url, { find: ["net income", "total current assets"], ...(secUserAgent ? { secUserAgent } : {}) }).then(
        (r) => `${r.parts} parts, ${"found" in r ? r.found.length : 0} lines found, ${"found" in r ? r.found.filter((f) => f.line.includes(" | ")).length : 0} of them table rows`,
        (e: unknown) => String(e),
      );
      console.log(`  annual report on sec.gov: ${outcome}, ${Date.now() - started} ms`);
    }
    expect(Number(opened)).toBeGreaterThan(0);
  });
});
