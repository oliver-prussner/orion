import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { accountState } from "@/modules/portfolio/services/account-state";
import { addManualTransaction, ManualEntryError, ManualTransactionInput } from "@/modules/portfolio/services/manual-entry";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities and amounts only.
const USER = "00000000-0000-4000-8000-0000000000c1";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let accountId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, USER, "manual@example.com");
  accountId = (await portfolioRepository(db, USER).createAccount({ name: "Manual", broker: "CommSec", baseCurrency: "AUD" })).id;
});

const deps = () => ({ portfolio: portfolioRepository(db, USER), securities: securityMasterRepository(db) });
const add = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId, notes: "", ...fields }));

describe("manual entry", () => {
  it("validates form input with plain messages", () => {
    const bad = (fields: Record<string, string>) => {
      const r = ManualTransactionInput.safeParse({ accountId, ...fields });
      return r.success ? null : r.error.issues[0]!.message;
    };
    expect(bad({ type: "buy", tradeDate: "2025-01-02", code: "OLD", quantity: "1,000", price: "1" })).toMatch(/no \$ or commas/);
    expect(bad({ type: "buy", tradeDate: "2025-01-02", code: "OLD", quantity: "0", price: "1" })).toMatch(/more than zero/);
    expect(bad({ type: "dividend", tradeDate: "2025-01-02", code: "OLD", amount: "10", frankingPercent: "101" })).toMatch(/at most 100/);
    expect(bad({ type: "dividend", tradeDate: "2025-01-02", code: "OLD", amount: "10", frankingCredit: "4.29" })).toMatch(/franked %/);
    expect(bad({ type: "takeover", tradeDate: "2025-01-02", code: "OLD", quantity: "1", relatedCode: "OLD", relatedQuantity: "1" })).toMatch(/must differ/);
    expect(bad({ type: "deposit", tradeDate: "2nd Jan", amount: "5" })).toMatch(/must be a date/);
  });

  it("records buys, a dividend, a split and a takeover, and the ledger carries cost into the new shares", async () => {
    await expect(add({ type: "buy", tradeDate: "2025-01-02", code: "OLD", quantity: "10000", price: "0.14", fees: "" })).rejects.toBeInstanceOf(ManualEntryError);
    await add({ type: "deposit", tradeDate: "2025-01-01", amount: "5000" });
    await add({ type: "buy", tradeDate: "2025-01-02", code: "old", securityName: "OLD MINING LTD", quantity: "10000", price: "0.14", fees: "", settlementDate: "", reference: "" });
    await add({ type: "buy", tradeDate: "2025-02-03", code: "NEW", securityName: "NEW METALS LTD", quantity: "100", price: "8.333", fees: "10", settlementDate: "2025-02-05", reference: "N1" });
    await add({ type: "dividend", tradeDate: "2025-03-01", code: "NEW", amount: "70", frankingPercent: "100", frankingCredit: "30", withholdingTax: "" });
    await add({ type: "split", tradeDate: "2025-04-01", code: "NEW", splitFrom: "1", splitTo: "2" });
    await add({ type: "takeover", tradeDate: "2025-05-01", code: "OLD", quantity: "10000", relatedCode: "NEW", relatedQuantity: "190" });

    const ledger = await deps().portfolio.listTransactions(accountId);
    // Units x price rounded to the cent, like a contract note: 100 x 8.333 = 833.30.
    expect(ledger.find((t) => t.externalReference === "manual:N1")).toMatchObject({ amount: "833.30", fees: "10", settlementDate: "2025-02-05" });

    const state = await accountState(deps().portfolio, accountId);
    const securities = await securityMasterRepository(db).findActive("ASX", ["OLD", "NEW"]);
    const newId = securities.get("NEW")!.id;
    expect(state.holdings).toHaveLength(1);
    expect(state.holdings[0]!.securityId).toBe(newId);
    // 200 split shares + 190 from the takeover; cost 843.30 + 1400.00 carried over.
    expect(state.holdings[0]!.quantity.toString()).toBe("390");
    expect(state.holdings[0]!.costBase.toFixed(2)).toBe("2243.30");
    expect(state.holdings[0]!.firstAcquiredOn).toBe("2025-01-02");
    expect(state.income[0]).toMatchObject({ securityId: newId });

    await expect(add({ type: "buy", tradeDate: "2025-02-03", code: "NEW", quantity: "1", price: "1", fees: "", settlementDate: "", reference: "N1" })).rejects.toThrow();
    await expect(add({ type: "sell", tradeDate: "2025-02-03", code: "NEW", quantity: "1", price: "1", fees: "", settlementDate: "2025-02-01", reference: "" })).rejects.toThrow(/before the trade date/);
  });
});
