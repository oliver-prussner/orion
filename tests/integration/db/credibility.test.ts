import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { credibilityRepository, PromiseError } from "@/core/db/repositories/credibility";
import { plainDate } from "@/core/finance";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company and promises only (issue #254).
const ALICE = "00000000-0000-4000-8000-0000000c4ed1";
const BOB = "00000000-0000-4000-8000-0000000c4ed2";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let sec: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'CRD', 'Credible Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`);
  sec = r.rows[0]!.id;
});

const promise = (statement: string, madeOn: string, dueBy: string) => ({ securityId: sec, kind: "guidance" as const, statement, madeOn: plainDate(madeOn), dueBy: plainDate(dueBy), sourceDescription: "Results presentation" });

describe("management credibility ledger (#254)", () => {
  it("records promises and outcomes, scores them, and keeps each user's ledger apart", async () => {
    const repo = credibilityRepository(db, ALICE);
    const a = await repo.add(promise("FY26 production 100 kt", "2025-08-20", "2026-06-30"));
    const b = await repo.add(promise("First ore by March 2026", "2025-08-20", "2026-03-31"));
    await repo.add(promise("Costs below $50/t", "2025-08-20", "2027-06-30"));
    expect(await repo.resolve(a.id, { outcome: "delivered", resolvedOn: plainDate("2026-07-25"), resolutionSource: "FY26 report" })).toMatchObject({ outcome: "delivered" });
    await repo.resolve(b.id, { outcome: "missed", resolvedOn: plainDate("2026-04-02"), resolutionSource: "March quarterly" });
    expect(await repo.resolve(b.id, { outcome: "delivered", resolvedOn: plainDate("2026-05-01"), resolutionSource: "x" })).toBeNull();

    const score = (await repo.scores([sec], plainDate("2026-12-01"))).get(sec)!;
    expect(score).toMatchObject({ promises: 3, resolved: 2, delivered: 1, missed: 1, pending: 1, overdue: 0 });
    expect(score.hitRatePercent!.toString()).toBe("50");
    expect(score.onTimePercent!.toString()).toBe("50"); // a guided number is on time once met: it is reported after its period
    expect((await repo.forSecurity(sec)).map((p) => p.statement)).toEqual(["First ore by March 2026", "FY26 production 100 kt", "Costs below $50/t"]);
    expect(await credibilityRepository(db, BOB).forSecurity(sec)).toEqual([]);
    expect((await repo.settled()).map((p) => [p.publisher, p.outcome]).sort()).toEqual([["Credible Ltd", "delivered"], ["Credible Ltd", "missed"]]);
    expect(await credibilityRepository(db, BOB).settled()).toEqual([]);
    expect(await credibilityRepository(db, BOB).resolve(a.id, { outcome: "missed", resolvedOn: plainDate("2026-07-25"), resolutionSource: "x" })).toBeNull();
  });

  it("refuses bad input and fixes a resolved promise in the database", async () => {
    const repo = credibilityRepository(db, ALICE);
    await expect(repo.add(promise("Backwards", "2026-02-01", "2026-01-01"))).rejects.toThrow(PromiseError);
    await expect(repo.add({ ...promise("No source", "2026-01-01", "2026-02-01"), sourceDescription: "  " })).rejects.toThrow(/where it was said/);
    const p = await repo.add(promise("Mistake", "2026-01-01", "2026-02-01"));
    await expect(client.query("update management_promises set statement = 'Changed' where id = $1", [p.id])).rejects.toThrow(/Only the outcome/);
    expect(await repo.deletePending(p.id)).toBe(true);
    const resolved = (await repo.forSecurity(sec)).find((x) => x.outcome === "delivered")!;
    expect(await repo.deletePending(resolved.id)).toBe(false);
    await expect(client.query("delete from management_promises where id = $1", [resolved.id])).rejects.toThrow(/permanent record/);
    await expect(client.query("update management_promises set resolution_note = 'later' where id = $1", [resolved.id])).rejects.toThrow(/permanent record/);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'management_promises' and user_id = $1", [ALICE]);
    expect(audit.rows[0]!.n).toBe(7); // 4 promises, 2 outcomes, 1 delete
  });
});
