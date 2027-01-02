import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { addDays, plainDate, toDecimal, type PlainDate } from "@/core/finance";
import { loadPurchaseFit, roomText } from "@/core/portfolio";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities, prices and holdings only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const TODAY = plainDate("2026-12-16");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};
const security = (ticker: string) => ({ id: ids[ticker]!, ticker, exchangeCode: "ASX", currency: "AUD", type: ticker === "PFF" ? "etf" : "stock" });

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('ASX', 'XASX', 'Test ASX', 'AU', 'AUD', 'Australia/Sydney') on conflict do nothing`);
  const secs = await client.query<{ id: string; ticker: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, k::security_type, 'AUD' from exchanges, (values ('PF1', 'stock'), ('PF2', 'stock'), ('PF3', 'stock'), ('PFF', 'etf')) v(t, k) where code = 'ASX' returning id, ticker`,
  );
  for (const r of secs.rows) ids[r.ticker] = r.id;
  // PF1 and PF2 rise and fall together (10 or 11, 20 or 22); the fund stays at 100. PF3 has one close only.
  const rows = [`('${ids.PF3}', '${TODAY}', 4)`];
  for (let i = 0, d: PlainDate = addDays(TODAY, -200); d <= TODAY; i += 1, d = addDays(d, 1)) {
    const up = i % 3 === 0;
    rows.push(`('${ids.PF1}', '${d}', ${up ? 11 : 10})`, `('${ids.PF2}', '${d}', ${up ? 22 : 20})`, `('${ids.PFF}', '${d}', ${i % 2 === 0 ? 100 : 101})`);
  }
  await client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select v.s::uuid, v.d::date, v.c, 'AUD', 'test', 'personal', now() from (values ${rows.join(", ")}) v(s, d, c)`);
  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Alice trading", broker: "CommSec", baseCurrency: "AUD" });
  for (const [ticker, quantity, price, amount] of [["PF1", "100", "10", "1000"], ["PFF", "90", "100", "9000"]] as const)
    await repo.addTransaction({ accountId: account.id, type: "buy", tradeDate: "2026-07-01", currency: "AUD", fees: "0", securityId: ids[ticker]!, quantity, price, amount });
});

const checked = async (ticker: string, amount: string | null = null, user = ALICE) => {
  const r = await loadPurchaseFit(db, user, security(ticker), amount === null ? null : toDecimal(amount), TODAY);
  if (r.status !== "checked") throw new Error(r.status);
  return r;
};

describe("purchase fit (D-200)", () => {
  it("holds a share that moves with one already owned to the same limit", async () => {
    // Day 200 is i = 200: PF1 10, PF2 20, fund 100. Total 1,000 + 9,000 = 10,000; suggested limit 20%.
    // PF2 alone: 2,000 / 0.8 = 2,500. With PF1: (2,000 - 1,000) / 0.8 = 1,250, which is 62 shares at 20.
    const r = await checked("PF2", "2000");
    expect(r.suggestedPolicy).toBe(true);
    expect(r.room.rules.map((x) => [x.rule, x.label, x.room.toFixed(0)]).slice(0, 2)).toEqual([["max_moves_together", "PF1 + PF2", "1250"], ["max_position", "PF2", "2500"]]);
    expect([r.units!.count.toString(), r.togetherKnown]).toEqual(["62", true]);
    expect(r.fit!.newlyBroken).toContain("max_moves_together"); // 3,000 of 12,000 = 25%
    expect(r.fit!.newlyBroken).not.toContain("max_position"); // 2,000 of 12,000 = 16.7%
    expect(roomText("PF2", r).headline).toBe("You can add up to $1,250 of PF2 and stay within the limits Orion can check.");
  });

  it("names what it cannot check and treats an empty portfolio apart", async () => {
    const r = await checked("PF3");
    expect([r.togetherKnown, r.fit, r.room.most!.toFixed(0), r.units!.count.toString()]).toEqual([false, null, "2500", "625"]);
    expect(roomText("PF3", r).lines.join(" ")).toMatch(/No sector is recorded for PF3.*Too few prices/);
    const empty = await checked("PF1", null, BOB);
    expect([empty.room.firstPurchase, empty.units]).toEqual([true, null]);
    expect(roomText("PF1", empty).headline).toContain("first investment");
    expect(roomText("PFF", await checked("PFF")).headline).toBe("None of your limits caps PFF.");
  });

  it("answers through the connector and refuses amounts that make no sense", async () => {
    const tool = ORION_TOOLS.find((t) => t.name === "check_purchase_fit")!;
    const ctx = { db, userId: ALICE, origin: "https://orion.example", now: new Date("2026-12-16T01:00:00Z") };
    expect(await runTool(tool, ctx, { security: "PF2", amount: "2000" })).toMatchObject({
      ok: true,
      result: { security: "ASX:PF2", currency: "AUD", room: { most: "1250.00", wholeShares: { count: "62" } }, withAmount: { amount: "2000.00", newlyBroken: ["max_moves_together"], expectedYearlyReturn: null }, link: "https://orion.example/portfolio/fit?code=PF2&exchange=ASX&amount=2000" },
    });
    expect(await runTool(tool, ctx, { security: "PF1" })).toMatchObject({ ok: true, result: { withAmount: null } });
    expect((await runTool(tool, ctx, { security: "PF2", amount: "0" })).ok).toBe(false);
    expect((await runTool(tool, ctx, { security: "PF2", amount: "1,000" })).ok).toBe(false);
  });
});
