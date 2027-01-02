import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { loadPortfolioReview, withoutReasons, reasonForTrade } from "@/core/briefing/portfolio-review";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { addDays, plainDate, type PlainDate } from "@/core/finance";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities, prices and holdings only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const TODAY = plainDate("2026-12-16");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('ASX', 'XASX', 'Test ASX', 'AU', 'AUD', 'Australia/Sydney') on conflict do nothing`);
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, k::security_type, 'AUD' from exchanges, (values ('RV1', 'stock'), ('RV2', 'stock'), ('RVF', 'etf')) v(t, k) where code = 'ASX' returning id, ticker`,
  );
  for (const r of secs.rows) ids[r.ticker] = r.id;

  // RV1 closes at 10 until 30 November, then 12. RV2 stays at 5. The index fund goes from 100 to 105 the same day.
  const rows: string[] = [];
  for (let d: PlainDate = addDays(TODAY, -200); d <= TODAY; d = addDays(d, 1)) {
    const late = d > "2026-11-30";
    rows.push(`('${ids.RV1}', '${d}', ${late ? 12 : 10})`, `('${ids.RV2}', '${d}', 5)`, `('${ids.RVF}', '${d}', ${late ? 105 : 100})`);
  }
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
     select v.s::uuid, v.d::date, v.c, 'AUD', 'test', 'personal', now() from (values ${rows.join(", ")}) v(s, d, c)`,
  );

  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Alice trading", broker: "CommSec", baseCurrency: "AUD" });
  await repo.setBenchmark(account.id, ids.RVF!);
  const trade = (type: "buy" | "sell", ticker: string, tradeDate: string, quantity: string, price: string, amount: string) =>
    repo.addTransaction({ accountId: account.id, type, tradeDate, currency: "AUD", fees: "0", securityId: ids[ticker]!, quantity, price, amount });
  await trade("buy", "RV1", "2026-07-01", "100", "10", "1000"); // 1,000, before the period
  await trade("buy", "RVF", "2026-07-01", "5", "100", "500"); // 500, before the period
  await trade("buy", "RV2", "2026-10-01", "100", "5", "500"); // 500, in the period
  await trade("sell", "RV2", "2026-11-02", "100", "5", "500"); // all sold again, in the period

  await journalRepository(db, ALICE).recordDecision({ securityId: ids.RV2!, action: "buy", decidedOn: plainDate("2026-09-28"), reasons: "Cheap against its assets." });
});

describe("portfolio review", () => {
  it("measures the period against the index and splits the gain by holding", async () => {
    const review = await loadPortfolioReview(db, ALICE, TODAY, 3);
    expect(review).toMatchObject({ from: "2026-09-17", to: "2026-12-16", months: 3 });
    const result = review.accounts[0]!.result;
    if (!result.measured) throw new Error(result.why);
    // RV1: 100 x (12 - 10) = 200. Index fund: 5 x (105 - 100) = 25. RV2 never moved. Total 225 on 1,500 = 15%.
    expect(result.gain).toBe("225.00");
    expect(result.timeWeightedReturn).toBe("0.1500");
    expect(result.holdings.map((h) => [h.security, h.gain])).toEqual([["RV1", "200.00"], ["RVF", "25.00"], ["RV2", "0.00"]]);
    // The index price went from 100 to 105, after RV2's 500 had come and gone: the 1,500 there from the start would have made 75.
    // Average money in: 1,500 + 500 for 32 of 91 days = 1,675.82; (225 - 75) / 1,675.82 = 8.95%.
    expect(result.against[0]).toMatchObject({ index: "Account benchmark", indexReturn: "0.0500", indexDividendsIncluded: false, sameMoneyGain: "75.00", difference: "0.0895" });
  });

  it("matches trades with recorded reasons and lists what needs deciding", async () => {
    const review = await loadPortfolioReview(db, ALICE, TODAY, 3);
    expect(review.trades).toEqual([
      { code: "RV2", side: "sell", date: "2026-11-02", reason: null, since: null },
      { code: "RV2", side: "buy", date: "2026-10-01", reason: "Cheap against its assets.", since: null },
    ]);
    expect(review.toDecide).toContain("RV2: no reason recorded for the sell on 2026-11-02.");
    expect(review.toDecide).toContain("RV1: held with no written reasons, so nothing says when to sell.");
    // Nothing is researched here: the company is named, the fund is not.
    expect(review.holdings.map((h) => [h.security, h.research])).toEqual([["RV1", "none"], ["RVF", null]]);
    expect(review.toDecide.filter((t) => t.includes("has no research"))).toEqual(["RV1: Orion has no research on it, so it has no value or score to judge the holding by."]);
    // Funds need no thesis, and trades before the period are not listed.
    expect(review.toDecide.join("\n")).not.toContain("RVF: held with no written reasons");
    // RV1 is 1,200 of 1,725, well over the suggested limit for one company.
    expect(review.limits).toMatchObject({ checked: true, suggestedPolicy: true });
    // At 20% of 1,725 it may be 345: 855 to sell, or 1,200 / 0.2 - 1,725 = 4,275 to add elsewhere.
    const back = review.limits.checked ? review.limits.waysBack.find((w) => w.over === "RV1") : undefined;
    expect(back?.sell).toMatch(/^Sell \d+ of \d+ RV1 shares, about \$855, /);
    expect(back?.add).toContain("about $4,275 of new money");
    expect(back?.gain).toMatch(/capital (gain|loss) of about/);
    expect(review.toDecide.some((t) => t.includes("over the") && t.includes("RV1"))).toBe(true);
  });

  it("puts more than three trades without a reason on one line", () => {
    const trade = (code: string, date: string) => ({ code, side: "buy" as const, date: plainDate(date), reason: null });
    const four = [trade("AA", "2026-10-02"), trade("AA", "2026-10-02"), trade("BB", "2026-09-01"), trade("AA", "2026-08-01"), trade("AA", "2026-07-01")];
    expect(withoutReasons(four)).toEqual(["No reason recorded for 4 trades: AA 3, BB 1. The newest is the buy of AA on 2026-10-02."]);
    expect(withoutReasons(four.slice(0, 4))).toHaveLength(3);
  });

  it("says when drafted reasons already wait for a yes", async () => {
    await client.query(
      `insert into thesis_drafts (user_id, security_id, statement, would_change_my_mind, pillars, proposer) values ($1, $2, 'Made up.', 'Made up.', '[{"title":"Made up","killCriteria":"Made up","indicators":[]}]', 'Test')`,
      [ALICE, ids.RV1],
    );
    const review = await loadPortfolioReview(db, ALICE, TODAY, 3);
    expect(review.toDecide).toContain("RV1: held with no written reasons, so nothing says when to sell. Claude has drafted some: accept or change them under Waiting for you.");
    await client.query("delete from thesis_drafts where user_id = $1", [ALICE]);
  });

  it("does not take a reason for the other side or from long before", () => {
    const trade = { securityId: "s", side: "buy" as const, date: plainDate("2026-10-01") };
    const decision = (action: "buy" | "sell", decidedOn: string) => ({ securityId: "s", action, decidedOn, reasons: `${action} ${decidedOn}` });
    expect(reasonForTrade(trade, [decision("sell", "2026-10-01"), decision("buy", "2026-08-31"), decision("buy", "2026-10-16")])).toBeNull();
    expect(reasonForTrade(trade, [decision("buy", "2026-09-01"), decision("buy", "2026-10-03")])).toBe("buy 2026-10-03");
  });

  it("answers through the connector with the user's own portfolio only", async () => {
    const tool = ORION_TOOLS.find((t) => t.name === "get_portfolio_review")!;
    const ctx = (userId: string) => ({ db, userId, origin: "https://orion.example", now: new Date("2026-12-16T01:00:00Z") });
    expect(await runTool(tool, ctx(ALICE), {})).toMatchObject({ ok: true, result: { months: 3, accounts: [{ name: "Alice trading" }], link: "https://orion.example/portfolio" } });
    expect(await runTool(tool, ctx(BOB), {})).toMatchObject({ ok: true, result: { accounts: [], trades: [], holdings: [], toDecide: [] } });
    expect((await runTool(tool, ctx(ALICE), { months: 13 })).ok).toBe(false);
  });

  it("says what each trade has done against the ASX 200 since", async () => {
    const fund = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'STW', 'Test fund', 'etf', 'AUD' from exchanges where code = 'ASX' returning id`)).rows[0]!.id;
    await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select $1, date, close, currency, provider, licence, retrieved_at from prices_daily where security_id = $2`, [fund, ids.RVF]);
    const { trades } = await loadPortfolioReview(db, ALICE, TODAY, 3);
    // RV2 stayed at 5 while the fund rose 5%: 25 lost on the 500 bought, and saved on the 500 sold.
    const since = { to: "2026-12-16", shares: "0.0000", index: "0.0500", dividendsIncluded: false };
    expect(trades.map((t) => [t.side, t.since])).toEqual([["sell", { ...since, helpedBy: "25.00" }], ["buy", { ...since, helpedBy: "-25.00" }]]);
  });

  it("asks about a company expected to return less than required, until a decision is written down (D-207)", async () => {
    await valuationsRepository(db, ALICE).saveVersion({ securityId: ids.RV1!, asOf: TODAY, inputs: { ...exampleValuationInputs, price: "100", priceDate: TODAY }, dataSnapshot: { source: "test" } });
    const asked = async () => (await loadPortfolioReview(db, ALICE, TODAY, 3)).toDecide.filter((t) => t.startsWith("RV1: Your valuation expects"));
    expect(await asked()).toEqual([expect.stringMatching(/below the 10% Orion suggests asking for\..* It is \d+% of what you own\.$/)]);
    await journalRepository(db, ALICE).recordDecision({ securityId: ids.RV1!, action: "hold", decidedOn: TODAY, reasons: "Made-up: waiting for the mine plan." });
    expect(await asked()).toEqual([]);
  });
});
