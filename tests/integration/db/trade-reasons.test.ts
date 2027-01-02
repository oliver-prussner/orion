import { expect, it } from "vitest";
import { journalRepository } from "@/core/db/repositories/journal";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and trades only (D-203).
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

it("finds trades with no decision of the same kind from 30 days before, for their owner only", async () => {
  const { client, db } = await createTestDatabase();
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const ids: string[] = [];
  for (const ticker of ["TRA", "TRB"])
    ids.push((await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Test', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [ticker])).rows[0]!.id);
  const [a, b] = ids as [string, string];
  const repo = portfolioRepository(db, ALICE);
  const account = await repo.createAccount({ name: "Main", broker: "CommSec", baseCurrency: "AUD" });
  const trade = (type: "buy" | "sell", securityId: string, tradeDate: string) => repo.addTransaction({ accountId: account.id, type, tradeDate, currency: "AUD", fees: "0", securityId, quantity: "1", price: "10", amount: "10" });
  await trade("buy", a, "2026-12-01"); // before the day asked about
  await trade("buy", a, "2026-12-20");
  await trade("buy", a, "2026-12-20"); // a second part of one order
  await trade("buy", a, "2027-02-01");
  await trade("sell", a, "2027-02-02");
  await trade("buy", b, "2027-01-10");

  const journal = journalRepository(db, ALICE);
  const list = async () => (await journal.tradesWithoutDecision("2026-12-19")).map((t) => `${t.action} ${t.ticker} ${t.tradeDate}`);
  expect(await list()).toEqual(["sell TRA 2027-02-02", "buy TRA 2027-02-01", "buy TRB 2027-01-10", "buy TRA 2026-12-20"]);
  // 15 December is within 30 days of the first buy and not of the one in February; holding explains nothing.
  await journal.recordDecision({ securityId: a, action: "buy", decidedOn: "2026-12-15", reasons: "r" });
  await journal.recordDecision({ securityId: b, action: "hold", decidedOn: "2027-01-10", reasons: "r" });
  await journalRepository(db, BOB).recordDecision({ securityId: b, action: "buy", decidedOn: "2027-01-10", reasons: "r" });
  expect(await list()).toEqual(["sell TRA 2027-02-02", "buy TRA 2027-02-01", "buy TRB 2027-01-10"]);
  // Written down late still counts.
  await journal.recordDecision({ securityId: a, action: "sell", decidedOn: "2027-03-20", reasons: "r" });
  expect(await list()).toEqual(["buy TRA 2027-02-01", "buy TRB 2027-01-10"]);
  expect(await journalRepository(db, BOB).tradesWithoutDecision("2026-12-19")).toEqual([]);
});
