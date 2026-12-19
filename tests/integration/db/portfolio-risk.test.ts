import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository, type NewTransaction } from "@/core/db/repositories/portfolio";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { addDays, plainDate } from "@/core/finance";
import { holdingCorrelations, loadPortfolioRules, loadPortfolioStress } from "@/core/portfolio";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities, prices and holdings only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const AS_OF = plainDate("2026-12-16");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('ASX', 'XASX', 'Test ASX', 'AU', 'AUD', 'Australia/Sydney') on conflict do nothing`);
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, 'stock', 'AUD' from exchanges, (values ('RK1'), ('RK2'), ('RK3')) v(t) where code = 'ASX' returning id, ticker`,
  );
  for (const r of secs.rows) ids[r.ticker] = r.id;

  // 80 daily closes. RK2 is always twice RK1 (same daily returns); RK3 follows its own pattern.
  const rows: string[] = [];
  for (let i = 0; i < 80; i++) {
    const date = addDays(AS_OF, i - 79);
    const one = (10 + ((i * 7) % 5) - 2 + i * 0.01).toFixed(2);
    rows.push(`('${ids.RK1}', '${date}', ${one})`, `('${ids.RK2}', '${date}', ${(Number(one) * 2).toFixed(2)})`, `('${ids.RK3}', '${date}', ${(20 + (i % 2 === 0 ? 1 : -1) * ((i * 3) % 4)).toFixed(2)})`);
  }
  await client.query(
    `insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
     select v.s::uuid, v.d::date, v.c, 'AUD', 'test', 'personal', now() from (values ${rows.join(", ")}) v(s, d, c)`,
  );

  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Alice trading", broker: "CommSec", baseCurrency: "AUD" });
  const buy = (securityId: string, quantity: string): NewTransaction => ({ accountId: account.id, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", securityId, quantity, price: "1", amount: quantity });
  await repo.addTransaction(buy(ids.RK1!, "100"));
  await repo.addTransaction(buy(ids.RK2!, "50"));
  await repo.addTransaction(buy(ids.RK3!, "100"));

  const links = relationshipsRepository(db, ALICE);
  const gold = await links.ensureEntity({ kind: "commodity", name: "Gold" });
  await links.add({ kind: "exposed_to", from: { securityId: ids.RK1! }, to: { entityId: gold.id }, category: "analytical_inference" });
});

describe("portfolio risk", () => {
  it("finds holdings that move together from stored closes", async () => {
    const c = await holdingCorrelations(db, [ids.RK1!, ids.RK2!, ids.RK3!], AS_OF);
    const pair = c.pairs.find((p) => [p.a, p.b].sort().join() === [ids.RK1!, ids.RK2!].sort().join())!;
    expect(pair.value.toFixed(4)).toBe("1.0000");
    expect(pair.shared).toBe(79);
    expect(c.groups).toEqual([[ids.RK1!, ids.RK2!].sort()]);
  });

  it("names the hardest-hitting targeted scenario, its drivers, and the group", async () => {
    const s = (await loadPortfolioStress(db, ALICE, AS_OF))!;
    expect(s.baseCurrency).toBe("AUD");
    // Australian shares fall 25% hits all three equally; gold -25% hits RK1 only, so the ASX fall is worse.
    expect(s.worst).toMatchObject({ id: "asx-fall-25", changePercent: "-25.00" });
    expect(s.results.find((r) => r.scenario.id === "gold-fall-25")!.holdings.filter((h) => !h.change.isZero()).map((h) => h.securityId)).toEqual([ids.RK1]);
    expect(s.movesTogether).toEqual([["RK1", "RK2"]]);
  });

  it("holds the group to the single-company limit in the policy rules", async () => {
    const rules = await loadPortfolioRules(db, ALICE, AS_OF);
    if (rules.status !== "checked") throw new Error(rules.status);
    const together = rules.rules.find((r) => r.result.rule === "max_moves_together")!;
    // Last closes: RK1 11.79 x 100 = 1,179; RK2 23.58 x 50 = 1,179; RK3 19 x 100 = 1,900. Group 2,358 of 4,258 = 55.4%, over the suggested 20%.
    expect(together.level).toBe("over");
    expect(together.result.offenders).toEqual(["RK1 + RK2"]);
    expect(together.result.actualPercent!.toFixed(1)).toBe("55.4");
  });
});
