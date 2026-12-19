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

  it("records a capital return and a demerger, and the ledger moves cost base (hand-worked)", async () => {
    const acct = (await deps().portfolio.createAccount({ name: "Corporate actions", broker: "CommSec", baseCurrency: "AUD" })).id;
    const put = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId: acct, notes: "", ...fields }));
    expect(ManualTransactionInput.safeParse({ accountId: acct, type: "demerger", tradeDate: "2025-01-02", code: "PAR", relatedCode: "KID", relatedQuantity: "1", costBasePercent: "120" }).error?.issues[0]?.message).toMatch(/at most 100/);

    await put({ type: "buy", tradeDate: "2025-01-02", code: "PAR", securityName: "PARENT GROUP LTD", quantity: "400", price: "10", fees: "0", settlementDate: "", reference: "" });
    // 400 x 10 = 4,000 cost. Capital return of 400 lowers it to 3,600.
    await put({ type: "capital_return", tradeDate: "2025-03-01", code: "PAR", amount: "400" });
    // Demerger: 100 KID received, 25% of 3,600 = 900 moves across.
    await put({ type: "demerger", tradeDate: "2025-06-01", code: "PAR", relatedCode: "KID", relatedSecurityName: "KID HOLDINGS LTD", relatedQuantity: "100", costBasePercent: "25" });

    const state = await accountState(deps().portfolio, acct);
    const ids = await securityMasterRepository(db).findActive("ASX", ["PAR", "KID"]);
    const holding = (code: string) => state.holdings.find((h) => h.securityId === ids.get(code)!.id)!;
    expect([holding("PAR").quantity.toString(), holding("PAR").costBase.toFixed(2)]).toEqual(["400", "2700.00"]);
    expect([holding("KID").quantity.toString(), holding("KID").costBase.toFixed(2), holding("KID").firstAcquiredOn]).toEqual(["100", "900.00", "2025-01-02"]);
  });

  it("stores a dividend's ex-date and a demerger without roll-over, and the ledger uses them (hand-worked)", async () => {
    const acct = (await deps().portfolio.createAccount({ name: "Ex-date and no roll-over", broker: "CommSec", baseCurrency: "AUD" })).id;
    const put = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId: acct, notes: "", ...fields }));
    expect(ManualTransactionInput.safeParse({ accountId: acct, type: "dividend", tradeDate: "2025-03-01", code: "PAR", amount: "10", exDate: "2025-03-05" }).error?.issues[0]?.message).toMatch(/on or before the payment date/);

    await put({ type: "buy", tradeDate: "2025-01-02", code: "PAR", quantity: "100", price: "10", fees: "0", settlementDate: "", reference: "" });
    const dividend = await put({ type: "dividend", tradeDate: "2025-03-20", exDate: "2025-02-27", code: "PAR", amount: "25" });
    expect(dividend.exDate).toBe("2025-02-27");
    // Without roll-over the 50 KID2 count as bought on the implementation date; 10% of 1,000 = 100 moves across.
    const demerger = await put({ type: "demerger", tradeDate: "2025-06-01", code: "PAR", relatedCode: "KID2", relatedSecurityName: "KID TWO LTD", relatedQuantity: "50", costBasePercent: "10", noRollover: "on" });
    expect(demerger.demergerRollover).toBe(false);

    const state = await accountState(deps().portfolio, acct);
    const kid = (await securityMasterRepository(db).findActive("ASX", ["KID2"])).get("KID2")!.id;
    const holding = state.holdings.find((h) => h.securityId === kid)!;
    expect([holding.quantity.toString(), holding.costBase.toFixed(2), holding.firstAcquiredOn]).toEqual(["50", "100.00", "2025-06-01"]);
  });

  it("records sold rights as a gain with the holding unchanged (hand-worked)", async () => {
    const acct = (await deps().portfolio.createAccount({ name: "Rights", broker: "CommSec", baseCurrency: "AUD" })).id;
    const put = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId: acct, notes: "", ...fields }));
    await put({ type: "buy", tradeDate: "2024-01-10", code: "RTS", securityName: "RIGHTS MINING LTD", quantity: "100", price: "5", fees: "0", settlementDate: "", reference: "" });
    // Rights sold for 42.50 after brokerage: all gain, dated from the 2024-01-10 purchase (508 days).
    await put({ type: "rights_sale", tradeDate: "2025-06-01", code: "RTS", amount: "42.50" });
    const state = await accountState(deps().portfolio, acct);
    expect([state.holdings[0]!.quantity.toString(), state.holdings[0]!.costBase.toFixed(2)]).toEqual(["100", "500.00"]);
    expect(state.realisedGains.map((g) => [g.gain.toFixed(2), g.acquiredOn, g.daysHeld])).toEqual([["42.50", "2024-01-10", 508]]);
    await expect(
      deps().portfolio.addTransaction({ accountId: acct, type: "rights_sale", tradeDate: "2025-01-01", securityId: state.holdings[0]!.securityId, currency: "AUD" }, "test"),
    ).rejects.toThrow();
  });

  it("refuses badly shaped corporate actions at the database", async () => {
    const repo = deps().portfolio;
    const par = (await securityMasterRepository(db).findActive("ASX", ["PAR"])).get("PAR")!.id;
    await expect(repo.addTransaction({ accountId, type: "capital_return", tradeDate: "2025-01-01", securityId: par, currency: "AUD" }, "test")).rejects.toThrow();
    await expect(
      repo.addTransaction({ accountId, type: "demerger", tradeDate: "2025-01-01", securityId: par, relatedSecurityId: par, relatedQuantity: "1", costBasePercent: "10", currency: "AUD" }, "test"),
    ).rejects.toThrow();
    await expect(repo.addTransaction({ accountId, type: "deposit", tradeDate: "2025-01-01", amount: "1", costBasePercent: "10", currency: "AUD" }, "test")).rejects.toThrow();
    await expect(repo.addTransaction({ accountId, type: "deposit", tradeDate: "2025-01-01", amount: "1", exDate: "2024-12-30", currency: "AUD" }, "test")).rejects.toThrow();
    await expect(repo.addTransaction({ accountId, type: "dividend", tradeDate: "2025-01-01", securityId: par, amount: "1", exDate: "2025-01-05", currency: "AUD" }, "test")).rejects.toThrow();
    await expect(repo.addTransaction({ accountId, type: "deposit", tradeDate: "2025-01-01", amount: "1", demergerRollover: false, currency: "AUD" }, "test")).rejects.toThrow();
  });

  it("records a DRP as dividend plus allotment, and a bonus issue as a split (hand-worked)", async () => {
    const acct = (await deps().portfolio.createAccount({ name: "DRP and bonus", broker: "CommSec", baseCurrency: "AUD" })).id;
    const put = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId: acct, notes: "", ...fields }));
    await put({ type: "buy", tradeDate: "2025-01-02", code: "DRP", securityName: "DRP BANK LTD", quantity: "100", price: "20", fees: "10", settlementDate: "", reference: "" });
    // Dividend 150 reinvested: 7 units at 20.50 = 143.50, 6.50 left as cash.
    await put({ type: "drp", tradeDate: "2025-03-01", code: "DRP", amount: "150", frankingPercent: "100", frankingCredit: "64.29", quantity: "7", price: "20.50" });
    // 1 bonus for every 4 held: 107 x 5/4 = 133.75 units, cost unchanged.
    await put({ type: "bonus", tradeDate: "2025-04-01", code: "DRP", bonusHeld: "4", bonusReceived: "1" });

    const state = await accountState(deps().portfolio, acct);
    expect(state.holdings).toHaveLength(1);
    // Cost: 2,000 + 10 brokerage + 143.50 DRP allotment.
    expect([state.holdings[0]!.quantity.toString(), state.holdings[0]!.costBase.toFixed(2), state.holdings[0]!.firstAcquiredOn]).toEqual(["133.75", "2153.50", "2025-01-02"]);
    expect(state.income).toHaveLength(1);
    expect(state.income[0]!.gross.toFixed(2)).toBe("150.00");
    expect(state.income[0]!.frankingCredit.toFixed(2)).toBe("64.29");
    const ledger = await deps().portfolio.listTransactions(acct);
    // The DRP's dividend and allotment share a date and are saved together, so their order is not fixed.
    expect(ledger.map((t) => t.type).sort()).toEqual(["buy", "buy", "dividend", "split"]);
  });

  it("records a part-cash takeover and splits the cost base (hand-worked)", async () => {
    const acct = (await deps().portfolio.createAccount({ name: "Part cash", broker: "CommSec", baseCurrency: "AUD" })).id;
    const put = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId: acct, notes: "", ...fields }));
    expect(
      ManualTransactionInput.safeParse({ accountId: acct, type: "takeover", tradeDate: "2025-02-01", code: "TGT", quantity: "1", relatedCode: "BID", relatedQuantity: "1", cash: "5" }).error?.issues[0]?.message,
    ).toMatch(/value per share/);
    await put({ type: "buy", tradeDate: "2023-03-01", code: "TGT", securityName: "TARGET LTD", quantity: "100", price: "10", fees: "0", settlementDate: "", reference: "" });
    // 300 cash plus 50 BID at 18.00 (900): 25% of the 1,000 cost is disposed for a 50 gain; 750 rolls over.
    await put({ type: "takeover", tradeDate: "2025-02-01", code: "TGT", quantity: "100", relatedCode: "BID", relatedSecurityName: "BIDDER LTD", relatedQuantity: "50", cash: "300", valuePerShare: "18" });
    const state = await accountState(deps().portfolio, acct);
    expect(state.holdings.map((h) => [h.quantity.toString(), h.costBase.toFixed(2), h.firstAcquiredOn])).toEqual([["50", "750.00", "2023-03-01"]]);
    expect(state.realisedGains.map((g) => g.gain.toFixed(2))).toEqual(["50.00"]);
  });
});
