import { beforeAll, describe, expect, it } from "vitest";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { plainDate, toDecimal } from "@/core/finance";
import { discoveryEvidenceLine } from "@/core/research/discovery-evidence";
import { loadFoundEvidence } from "@/modules/research/services/found-evidence";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company.
const ALICE = "00000000-0000-4000-8000-0000000f0e01";
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  const t = await createTestDatabase();
  db = t.db;
  await createUser(t.client, ALICE, "alice-found@example.com");
  securityId = (await securityMasterRepository(db).ensure({ exchangeCode: "NYSE", ticker: "FNDX", name: "Found Example Inc", type: "stock", currency: "USD" }, ALICE, "test")).id;
});

describe("loadFoundEvidence", () => {
  it("reports what a discovery candidate has and what it still lacks", async () => {
    const today = plainDate("2026-12-19");
    const before = (await loadFoundEvidence(db, ALICE, [securityId], today)).get(securityId)!;
    expect(before).toEqual({ hasPrice: false, qualityScore: false, research: "none", valuation: false, bearCase: false, opportunityScore: false });
    await pricesRepository(db).upsert(securityId, [{ date: plainDate("2026-12-18"), open: null, high: null, low: null, close: toDecimal("10"), adjustedClose: null, volume: null, currency: "USD" as const }], {
      provider: "test",
      licence: "personal",
      retrievedAt: new Date("2026-12-19T00:00:00Z"),
    });
    const after = (await loadFoundEvidence(db, ALICE, [securityId], today)).get(securityId)!;
    expect(after.hasPrice).toBe(true);
    expect(discoveryEvidenceLine(after)).toBe("Still missing before a decision: a full quality score, published research, a valuation, a published bear case, an opportunity score.");
  });
});
