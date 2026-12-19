import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { investmentPolicyRepository, SUGGESTED_POLICY, type NewPolicyVersion } from "@/core/db/repositories/investment-policy";
import { PolicyInput } from "@/modules/portfolio/services/policy";
import { createTestDatabase, createUser } from "./test-database";

const USER = "00000000-0000-4000-8000-0000000000d1";
const OTHER = "00000000-0000-4000-8000-0000000000d2";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, USER, "policy@example.com");
  await createUser(client, OTHER, "other-policy@example.com");
});

const base: NewPolicyVersion = {
  goals: "Grow wealth over the long term",
  horizonYears: 10,
  maxPositionPercent: "20",
  maxSectorPercent: null,
  maxSpeculativePercent: "15",
  requiredReturnPercent: "10",
  otherRules: null,
  changeSummary: "First version",
};

describe("investment policy versions (#189)", () => {
  it("validates form input with plain messages", () => {
    const parse = (fields: Record<string, string>) =>
      PolicyInput.safeParse({ goals: "g", horizonYears: "", maxPositionPercent: "", maxSectorPercent: "", maxSpeculativePercent: "", requiredReturnPercent: "", otherRules: "", changeSummary: "c", ...fields });
    expect(parse({}).data).toMatchObject({ horizonYears: null, maxPositionPercent: null, otherRules: null });
    expect(parse({ maxPositionPercent: "0" }).error?.issues[0]?.message).toMatch(/above 0 and at most 100/);
    expect(parse({ maxSectorPercent: "1,5" }).success).toBe(false);
    expect(parse({ horizonYears: "2.5" }).error?.issues[0]?.message).toMatch(/whole years/);
    expect(parse({ goals: "  " }).error?.issues[0]?.message).toMatch(/what the money is for/);
    expect(parse({ bearCaseMaxAgeDays: "90", averagingDownFallPercent: "12.5" }).data).toMatchObject({ bearCaseMaxAgeDays: 90, averagingDownFallPercent: "12.5" });
    expect(parse({ bearCaseMaxAgeDays: "3" }).error?.issues[0]?.message).toMatch(/7 to 1095/);
  });

  it("uses Orion's suggested policy until one is saved", async () => {
    const fresh = "00000000-0000-4000-8000-0000000000d3";
    await createUser(client, fresh, "policy-fresh@example.com");
    const p = await investmentPolicyRepository(db, fresh).effective();
    expect([p.versionNumber, p.maxPositionPercent!.toString(), p.maxSectorPercent!.toString(), p.maxSpeculativePercent!.toString(), p.requiredReturnPercent!.toString(), p.horizonYears]).toEqual([0, "20", "35", "25", "10", 10]);
    expect(p).toBe(SUGGESTED_POLICY);
  });

  it("saves numbered versions, audits each, and refuses an unchanged policy", async () => {
    const repo = investmentPolicyRepository(db, USER);
    expect(await repo.current()).toBeNull();
    const v1 = await repo.saveVersion(base);
    expect([v1.versionNumber, v1.maxPositionPercent?.toString(), v1.maxSectorPercent]).toEqual([1, "20", null]);
    // "20.0" is the same limit as "20".
    await expect(repo.saveVersion({ ...base, maxPositionPercent: "20.0", changeSummary: "again" })).rejects.toThrow(/not changed/);
    const v2 = await repo.saveVersion({ ...base, maxPositionPercent: "15", changeSummary: "Tighter" });
    expect(v2.versionNumber).toBe(2);
    expect((await repo.current())!.maxPositionPercent!.toString()).toBe("15");
    expect((await repo.history()).map((v) => v.changeSummary)).toEqual(["Tighter", "First version"]);
    const audit = await db.execute(sql`select count(*)::int as n from audit_log where entity_type = 'investment_policy_versions' and user_id = ${USER}`);
    expect((audit.rows ?? audit)[0]).toEqual({ n: 2 });
    // A saved version is a permanent record (review T7, issue #253).
    await expect(client.query(`update investment_policy_versions set goals = 'changed' where user_id = $1`, [USER])).rejects.toThrow(/permanent record/);
    await expect(client.query(`delete from investment_policy_versions where user_id = $1`, [USER])).rejects.toThrow(/permanent record/);
  });

  it("keeps each user's policy apart and rejects bad limits", async () => {
    expect(await investmentPolicyRepository(db, OTHER).current()).toBeNull();
    await expect(investmentPolicyRepository(db, OTHER).saveVersion({ ...base, maxSectorPercent: "120" })).rejects.toThrow(/at most 100/);
    await expect(client.query(`insert into investment_policy_versions (user_id, version_number, goals, change_summary, max_position_percent) values ($1, 1, 'g', 'c', 0)`, [OTHER])).rejects.toThrow();
  });

  it("stores the buy-gate and averaging-down thresholds, and counts them as a change (issue #252)", async () => {
    const repo = investmentPolicyRepository(db, USER);
    const v3 = await repo.saveVersion({ ...base, maxPositionPercent: "15", bearCaseMaxAgeDays: 90, averagingDownFallPercent: "15", changeSummary: "Gate thresholds" });
    expect([v3.versionNumber, v3.bearCaseMaxAgeDays, v3.averagingDownFallPercent?.toString()]).toEqual([3, 90, "15"]);
    await expect(repo.saveVersion({ ...base, maxPositionPercent: "15", bearCaseMaxAgeDays: 90, averagingDownFallPercent: "15.0", changeSummary: "same" })).rejects.toThrow(/not changed/);
    await expect(repo.saveVersion({ ...base, bearCaseMaxAgeDays: 3, changeSummary: "too short" })).rejects.toThrow(/7 to 1095/);
    await expect(repo.saveVersion({ ...base, averagingDownFallPercent: "100", changeSummary: "too far" })).rejects.toThrow(/below 100/);
  });
});
