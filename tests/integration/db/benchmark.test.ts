import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { portfolioRepository } from "@/core/db/repositories/portfolio";
import { pricesRepository } from "@/core/db/repositories/prices";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { BenchmarkInput, setAccountBenchmark } from "@/modules/portfolio/services/benchmark";
import { ManualEntryError } from "@/modules/portfolio/services/manual-entry";
import { createTestDatabase, createUser } from "./test-database";

// Made-up securities only.
const USER = "00000000-0000-4000-8000-0000000000c3";
const OTHER = "00000000-0000-4000-8000-0000000000c4";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let accountId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, USER, "bench@example.com");
  await createUser(client, OTHER, "other@example.com");
  accountId = (await portfolioRepository(db, USER).createAccount({ name: "Bench", broker: "CommSec", baseCurrency: "AUD" })).id;
});

const deps = (user = USER) => ({ portfolio: portfolioRepository(db, user), securities: securityMasterRepository(db) });
const input = (fields: Record<string, string>) => BenchmarkInput.parse({ accountId, name: "", ...fields });

describe("account benchmark", () => {
  it("validates the code", () => {
    expect(BenchmarkInput.safeParse({ accountId, code: "not a code", name: "" }).success).toBe(false);
    expect(input({ code: " ioz " }).code).toBe("IOZ");
  });

  it("needs a name for an unknown code, then creates it, audits the change and syncs its prices", async () => {
    await expect(setAccountBenchmark(deps(), USER, input({ code: "BMK" }))).rejects.toThrow(ManualEntryError);
    expect(await setAccountBenchmark(deps(), USER, input({ code: "BMK", name: "BENCHMARK 200 ETF" }))).toMatch(/set to BMK/);
    const account = (await portfolioRepository(db, USER).getAccount(accountId))!;
    const bmk = (await securityMasterRepository(db).findActive("ASX", ["BMK"])).get("BMK")!;
    expect(account.benchmarkSecurityId).toBe(bmk.id);
    expect(bmk.type).toBe("etf");

    const audit = await db.execute(sql`select context, after from audit_log where entity_type = 'accounts' and action = 'update'`);
    expect(audit.rows ?? audit).toEqual([{ context: "portfolio: benchmark", after: { benchmarkSecurityId: bmk.id } }]);

    const targets = await pricesRepository(db).syncTargets("eodhd");
    expect(targets.find((t) => t.securityId === bmk.id)?.held).toBe(true);
  });

  it("clears the benchmark and refuses another user's account", async () => {
    expect(await setAccountBenchmark(deps(), USER, input({ code: "" }))).toBe("Benchmark removed.");
    expect((await portfolioRepository(db, USER).getAccount(accountId))!.benchmarkSecurityId).toBeNull();
    await expect(setAccountBenchmark(deps(OTHER), OTHER, input({ code: "BMK" }))).rejects.toThrow(/not found/);
  });
});
