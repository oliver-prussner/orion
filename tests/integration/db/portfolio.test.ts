import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository, type NewTransaction } from "@/core/db/repositories/portfolio";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up accounts, securities and trades only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let tst1: string;
let tst2: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const secs = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency)
     select id, t, 'Test ' || t, 'stock', 'AUD' from exchanges, (values ('TST1'), ('TST2')) v(t) returning id`,
  );
  [tst1, tst2] = secs.rows.map((r) => r.id) as [string, string];
});

async function aliceAccount(name: string) {
  return portfolioRepository(db, ALICE).createAccount({ name, broker: "CommSec", baseCurrency: "AUD" });
}

const buy = (accountId: string, extra: Partial<NewTransaction> = {}): NewTransaction => ({
  accountId,
  type: "buy",
  tradeDate: "2026-03-02",
  securityId: tst1,
  quantity: "100",
  price: "12.34",
  amount: "1234.00",
  currency: "AUD",
  fees: "9.95",
  ...extra,
});

describe("portfolio ledger", () => {
  it("records accounts and transactions with an audit entry for each change", async () => {
    const repo = portfolioRepository(db, ALICE);
    const account = await aliceAccount("Trading");
    const t = await repo.addTransaction(buy(account.id, { externalReference: "C1001" }), "manual entry");
    await repo.addTransaction({ accountId: account.id, type: "deposit", tradeDate: "2026-03-01", amount: "5000", currency: "AUD" });

    const ledger = await repo.listTransactions(account.id);
    expect(ledger.map((r) => r.type)).toEqual(["deposit", "buy"]);
    expect(ledger[1]).toMatchObject({ quantity: "100", price: "12.34", amount: "1234.00", fees: "9.95" });

    expect(await repo.deleteTransaction(t.id)).toBe(true);
    const audit = await client.query<{ action: string; entity_type: string }>(
      `select action, entity_type from audit_log where user_id = $1 order by occurred_at, id`,
      [ALICE],
    );
    expect(audit.rows.filter((r) => r.entity_type === "transactions").map((r) => r.action).sort()).toEqual(["create", "create", "delete"]);
    expect(audit.rows.some((r) => r.entity_type === "accounts" && r.action === "create")).toBe(true);
  });

  it("rejects transactions that do not fit their type", async () => {
    const repo = portfolioRepository(db, ALICE);
    const account = await aliceAccount("Shapes");
    const bad: NewTransaction[] = [
      buy(account.id, { securityId: null }),
      buy(account.id, { quantity: "0" }),
      buy(account.id, { amount: "-1" }),
      { accountId: account.id, type: "deposit", tradeDate: "2026-03-01", amount: "0", currency: "AUD" },
      { accountId: account.id, type: "dividend", tradeDate: "2026-03-01", securityId: tst1, amount: "10", currency: "AUD", frankingPercent: "120" },
      { accountId: account.id, type: "split", tradeDate: "2026-03-01", securityId: tst1, splitFrom: "1", splitTo: "0", currency: "AUD" },
      { accountId: account.id, type: "takeover", tradeDate: "2026-03-01", securityId: tst1, relatedSecurityId: tst1, quantity: "1", relatedQuantity: "1", currency: "AUD" },
      buy(account.id, { frankingPercent: "100" }),
      buy(account.id, { currency: "aud" }),
    ];
    for (const input of bad) {
      await expect(repo.addTransaction(input), JSON.stringify(input)).rejects.toThrow();
    }
    // Valid shapes for each corporate action pass.
    await repo.addTransaction({ accountId: account.id, type: "dividend", tradeDate: "2026-03-20", securityId: tst1, amount: "70", currency: "AUD", frankingPercent: "100", frankingCredit: "30" });
    await repo.addTransaction({ accountId: account.id, type: "split", tradeDate: "2026-04-01", securityId: tst1, splitFrom: "1", splitTo: "2", currency: "AUD" });
    await repo.addTransaction({ accountId: account.id, type: "takeover", tradeDate: "2026-05-01", securityId: tst1, relatedSecurityId: tst2, quantity: "200", relatedQuantity: "50", amount: "0", currency: "AUD" });
    expect(await repo.listTransactions(account.id)).toHaveLength(3);
  });

  it("rejects the same broker reference twice in one account", async () => {
    const repo = portfolioRepository(db, ALICE);
    const account = await aliceAccount("Duplicates");
    await repo.addTransaction(buy(account.id, { externalReference: "C2002" }));
    await expect(repo.addTransaction(buy(account.id, { externalReference: "C2002" }))).rejects.toThrow();
  });

  it("keeps users apart in code and in the database", async () => {
    const account = await aliceAccount("Private");
    await portfolioRepository(db, ALICE).addTransaction(buy(account.id));
    const bob = portfolioRepository(db, BOB);
    expect(await bob.getAccount(account.id)).toBeNull();
    expect(await bob.listTransactions(account.id)).toEqual([]);
    // Bob cannot attach a transaction to Alice's account.
    await expect(bob.addTransaction(buy(account.id))).rejects.toThrow();
    // Row-level security: Bob's session sees none of Alice's rows.
    const seen = await asUser(client, BOB, (tx) => tx.query("select * from transactions union all select t.* from transactions t"));
    expect(seen.rows).toHaveLength(0);
    const aliceSees = await asUser(client, ALICE, (tx) => tx.query("select * from accounts"));
    expect(aliceSees.rows.length).toBeGreaterThan(0);
  });
});
