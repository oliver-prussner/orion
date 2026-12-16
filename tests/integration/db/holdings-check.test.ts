import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { parseCommsecHoldingsCsv } from "@/modules/portfolio/import/commsec-holdings-csv";
import { syntheticHoldingsCsv } from "@/modules/portfolio/import/fixtures/synthetic-holdings";
import { checkHoldings } from "@/modules/portfolio/services/holdings-check";
import { addManualTransaction, ManualTransactionInput } from "@/modules/portfolio/services/manual-entry";
import { createTestDatabase, createUser } from "./test-database";

// Made-up holdings only.
const USER = "00000000-0000-4000-8000-0000000000d1";
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let accountId: string;
const deps = () => ({ portfolio: portfolioRepository(db, USER), securities: securityMasterRepository(db) });
const add = (fields: Record<string, string>) => addManualTransaction(deps(), USER, ManualTransactionInput.parse({ accountId, ...fields }));

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  await createUser(created.client, USER, "check@example.com");
  accountId = (await portfolioRepository(db, USER).createAccount({ name: "Check", broker: "CommSec", baseCurrency: "AUD" })).id;
  await add({ type: "buy", tradeDate: "2025-01-10", code: "XYZ", securityName: "EXAMPLE LTD", quantity: "1000", price: "2.50", fees: "10" });
  await add({ type: "buy", tradeDate: "2025-02-10", code: "XYZ", quantity: "170", price: "3.00", fees: "10" });
  await add({ type: "buy", tradeDate: "2025-03-10", code: "OLD", securityName: "OLD LTD", quantity: "5", price: "1.00", fees: "0" });
  // After the holdings date: must be ignored.
  await add({ type: "buy", tradeDate: "2025-07-01", code: "XYZ", quantity: "99", price: "3.00", fees: "0" });
});

describe("checkHoldings", () => {
  it("compares units on the CSV date and reports each difference", async () => {
    const check = await checkHoldings(deps(), accountId, parseCommsecHoldingsCsv(syntheticHoldingsCsv()));
    expect(check.asOf).toBe("2025-06-30");
    expect(check.allUnitsMatch).toBe(false);
    expect(check.rows.map((r) => [r.code, r.status, r.brokerUnits?.toString() ?? null, r.orionUnits?.toString() ?? null])).toEqual([
      ["ABC", "only_at_broker", "10", null],
      ["OLD", "only_in_orion", null, "5"],
      ["XYZ", "match", "1170", "1170"],
    ]);
    // (2500 + 10 + 510 + 10) / 1170 = 3030 / 1170 = 2.58974...
    expect(check.rows[2]!.orionAverageCost!.toFixed(3)).toBe("2.590");
    expect(check.rows[2]!.brokerAverageCost!.toFixed(3)).toBe("2.680");
  });
});
