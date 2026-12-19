import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { portfolioRepository, type NewTransaction } from "@/core/db/repositories/portfolio";
import { plainDate } from "@/core/finance";
import { biasFlagsFor, concentrationContext } from "@/core/research/bias-inputs";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities, trades and prices only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let big: string;
let small: string;
const TODAY = plainDate("2026-12-16");

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Made-up', 'stock', 'AUD' from exchanges, (values ('BIG'), ('SML')) v(t) where code = 'ASX' order by t returning id`,
  );
  [big, small] = secs.rows.map((r) => r.id) as [string, string];
  for (const [id, close] of [[big, "30"], [small, "10"]] as const) {
    await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) values ($1, '2026-12-15', $2, 'AUD', 'test', 'personal', now())`, [id, close]);
  }
  const trade = (accountId: string, t: Partial<NewTransaction>): NewTransaction => ({ accountId, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", ...t });
  const portfolio = portfolioRepository(db, ALICE);
  const a = await portfolio.createAccount({ name: "Made-up", baseCurrency: "AUD" });
  // BIG: 100 x 30 = 3000; SML: 100 x 10 = 1000. BIG is 75% of 4000.
  await portfolio.addTransaction(trade(a.id, { securityId: big, quantity: "100", price: "10", amount: "1000" }));
  await portfolio.addTransaction(trade(a.id, { securityId: small, quantity: "100", price: "10", amount: "1000" }));
});

describe("concentration bias check", () => {
  it("needs a policy with a largest-position limit", async () => {
    expect(await concentrationContext(db, ALICE, TODAY)).toBeNull();
  });

  it("flags a position above the limit with the portfolio share", async () => {
    await investmentPolicyRepository(db, ALICE).saveVersion({
      goals: "Made-up goals",
      horizonYears: 10,
      maxPositionPercent: "50",
      maxSectorPercent: null,
      maxSpeculativePercent: null,
      requiredReturnPercent: null,
      otherRules: null,
      changeSummary: "First version",
    });
    const context = await concentrationContext(db, ALICE, TODAY);
    expect(context!.weights.get(big)!.toString()).toBe("75");
    const flags = await biasFlagsFor(db, ALICE, big, TODAY);
    expect(flags.map((f) => f.kind)).toEqual(["concentration_creep"]);
    expect(flags[0]!.message).toBe("This position is 75.0% of the portfolio, above the 50.0% limit in investment policy v1, with no sell decision since the last buy on 2026-07-01.");
    expect(await biasFlagsFor(db, ALICE, small, TODAY, context)).toEqual([]);
  });
});
