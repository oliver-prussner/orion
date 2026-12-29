import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { automationRunDeps, runAutomation } from "@/core/automations";
import { automationsRepository } from "@/core/db/repositories/automations";
import { journalRepository } from "@/core/db/repositories/journal";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { plainDate } from "@/core/finance";
import { thesisState } from "@/core/theses/health";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company and thesis text only.
const ALICE = "00000000-0000-4000-8000-0000000000f1";
const BOB = "00000000-0000-4000-8000-0000000000f2";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-thesis@example.com");
  await createUser(client, BOB, "bob-thesis@example.com");
  securityId = (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "THS", name: "THESIS EXAMPLE LTD", type: "stock", currency: "AUD" }, ALICE, "test")).id;
});

const pillars = [
  {
    title: "Margins expand",
    killCriteria: "Operating margin below 10%",
    indicators: [
      { key: "00000000-0000-4000-8000-000000000011", kind: "metric" as const, label: "Operating margin", metric: "operating_margin", comparator: "at_least" as const, threshold: "0.15" },
      { key: "00000000-0000-4000-8000-000000000012", kind: "manual" as const, label: "Contracts renewed" },
    ],
  },
];

describe("structured theses (#191)", () => {
  it("stores pillars and sell conditions with the thesis version and refuses a bad structure", async () => {
    const journal = journalRepository(db, ALICE);
    const t = await journal.addThesis({ securityId, statement: "s", wouldChangeMyMind: "w", pillars, sellConditions: "Sell if margins fall" });
    expect([t.sellConditions, (t.pillars as unknown[]).length]).toEqual(["Sell if margins fall", 1]);
    await expect(journal.addThesis({ securityId, statement: "s", wouldChangeMyMind: "w", pillars: [{ ...pillars[0]!, title: "" }] })).rejects.toThrow();
    // Older theses without structure read as no pillars.
    const plain = await journal.addThesis({ securityId, statement: "s2", wouldChangeMyMind: "w2" });
    expect(thesisState(plain.pillars, undefined)).toEqual({ health: null, pillars: [] });
  });

  it("keeps every check, reads the latest per indicator, and works out health", async () => {
    const journal = journalRepository(db, ALICE);
    const thesis = await journal.addThesis({ securityId, statement: "s3", wouldChangeMyMind: "w3", pillars });
    const checks = thesisChecksRepository(db, ALICE);
    expect(thesisState(thesis.pillars, undefined).health).toBe("watch");
    await checks.record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000011", status: "fail", value: "0.12", period: "FY2025", source: "statements" }]);
    await checks.record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000011", status: "pass", value: "0.16", period: "FY2026", source: "statements" }]);
    await checks.record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000012", status: "pass", source: "manual", note: "Renewed in March" }], "user");
    const latest = (await checks.latest([thesis.id])).get(thesis.id)!;
    expect([latest.get("00000000-0000-4000-8000-000000000011")!.period, latest.get("00000000-0000-4000-8000-000000000012")!.note]).toEqual(["FY2026", "Renewed in March"]);
    expect(thesisState(thesis.pillars, latest).health).toBe("intact");
    expect(await checks.history(thesis.id)).toHaveLength(3);
    const audit = await client.query<{ n: number }>(`select count(*)::int as n from audit_log where entity_type = 'thesis_checks'`);
    expect(audit.rows[0]!.n).toBe(1);
  });

  it("carries checks into a new version when indicators keep their ids, even reordered (D-045)", async () => {
    const journal = journalRepository(db, ALICE);
    const checks = thesisChecksRepository(db, ALICE);
    const v1 = await journal.addThesis({ securityId, statement: "s4", wouldChangeMyMind: "w4", pillars });
    await checks.record([{ thesisId: v1.id, indicatorKey: "00000000-0000-4000-8000-000000000012", status: "fail", source: "manual", note: "Lost the tender" }], "user");
    // Version 2 puts a new pillar first and keeps the original indicators' ids.
    const v2 = await journal.addThesis({
      securityId,
      statement: "s5",
      wouldChangeMyMind: "w5",
      pillars: [{ title: "New pillar", killCriteria: "k", indicators: [{ key: "00000000-0000-4000-8000-000000000099", kind: "manual" as const, label: "Fresh check" }] }, pillars[0]!],
    });
    const latest = (await checks.latest([v2.id])).get(v2.id)!;
    expect(latest.get("00000000-0000-4000-8000-000000000012")!.note).toBe("Lost the tender");
    expect(latest.has("00000000-0000-4000-8000-000000000099")).toBe(false);
    expect(thesisState(v2.pillars, latest).health).toBe("broken");
  });

  it("refuses checks on another user's thesis and changes to past checks", async () => {
    const thesis = await journalRepository(db, ALICE).addThesis({ securityId, statement: "s4", wouldChangeMyMind: "w4", pillars });
    await expect(thesisChecksRepository(db, BOB).record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000012", status: "pass", source: "manual" }], "user")).rejects.toThrow(/not found/);
    expect((await thesisChecksRepository(db, BOB).latest([thesis.id])).size).toBe(0);
    await thesisChecksRepository(db, ALICE).record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000012", status: "pass", source: "manual" }]);
    await expect(client.query(`update thesis_checks set status = 'fail'`)).rejects.toThrow(/permanent record/);
  });
});

describe("broken-pillar alerts (#191)", () => {
  it("alerts once when the current thesis breaks, and again only after it recovers", async () => {
    const other = (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "THB", name: "THESIS BREAK LTD", type: "stock", currency: "AUD" }, BOB, "test")).id;
    const thesis = await journalRepository(db, BOB).addThesis({ securityId: other, statement: "s", wouldChangeMyMind: "w", pillars });
    const checks = thesisChecksRepository(db, BOB);
    const repo = automationsRepository(db, BOB);
    const a = await repo.create({ name: "Broken theses", kind: "thesis_broken", config: {}, schedule: "daily", minMateriality: "notable" });
    const run = (day: string) => runAutomation(automationRunDeps(db, BOB), a, { trigger: "manual", runDate: plainDate(day) });

    expect(await run("2027-01-04")).toMatchObject({ status: "succeeded", alertsRaised: 0 });
    await checks.record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000011", status: "fail", value: "0.12", period: "FY2026", source: "statements" }]);
    expect(await run("2027-01-05")).toMatchObject({ alertsRaised: 1 });
    const alert = (await repo.listAlerts()).find((x) => x.automationId === a.id)!;
    expect(alert).toMatchObject({ title: "THB: one of your reasons no longer holds", materiality: "material", securityId: other, level: "act_now" });
    expect(alert.reason).toBe("Margins expand: Operating margin (0.12, FY2026) failed. You said give it up if: Operating margin below 10%");
    expect((await repo.listRuns(a.id))[0]!.summary).toBe("Checked 1 company with written reasons, 1 broken, 1 new alert.");

    expect(await run("2027-01-06")).toMatchObject({ alertsRaised: 0 });
    await checks.record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000011", status: "pass", value: "0.16", period: "FY2026", source: "statements" }]);
    expect(await run("2027-01-07")).toMatchObject({ alertsRaised: 0 });
    await checks.record([{ thesisId: thesis.id, indicatorKey: "00000000-0000-4000-8000-000000000011", status: "fail", value: "0.09", period: "FY2027", source: "statements" }]);
    expect(await run("2027-01-08")).toMatchObject({ alertsRaised: 1 });
  });
});
