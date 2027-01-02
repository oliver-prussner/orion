import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { credibilityRepository } from "@/core/db/repositories/credibility";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { journalRepository } from "@/core/db/repositories/journal";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { thesisChecksRepository } from "@/core/db/repositories/thesis-checks";
import { timelineRepository } from "@/core/db/repositories/timeline";
import { addDays, plainDate } from "@/core/finance";
import { buildTimeline } from "@/core/research/timeline";
import { loadCompanyTimeline } from "@/core/research/timeline-load";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company, thesis, claims and promises only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const KEY = "11111111-1111-4111-8111-111111111111";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  securityId = (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "TLX", name: "TIMELINE EXAMPLE LTD", type: "stock", currency: "AUD" }, ALICE, "test")).id;

  const thesis = await journalRepository(db, ALICE).addThesis({
    securityId,
    statement: "Example thesis statement.",
    wouldChangeMyMind: "Margins fall.",
    pillars: [{ title: "Margins", killCriteria: "Two years of falling margins.", indicators: [{ key: KEY, kind: "manual", label: "Margins hold" }] }],
    conviction: 3,
  });
  const checks = thesisChecksRepository(db, ALICE);
  await checks.record([{ thesisId: thesis.id, indicatorKey: KEY, status: "pass", source: "manual" }], "user");
  await checks.record([{ thesisId: thesis.id, indicatorKey: KEY, status: "pass", source: "manual" }], "user");
  await checks.record([{ thesisId: thesis.id, indicatorKey: KEY, status: "fail", source: "manual", note: "Margin fell." }], "user");

  const claim = await client.query<{ id: string }>(`insert into claims (user_id, text, category, security_id) values ($1, 'Demand will double.', 'speculation', $2) returning id`, [ALICE, securityId]);
  await evidenceChecksRepository(db, ALICE).reviewClaim(claim.rows[0]!.id, "outdated", "Old forecast.");

  const promises = credibilityRepository(db, ALICE);
  const p = await promises.add({ securityId, kind: "milestone", statement: "First production", madeOn: plainDate("2026-03-01"), dueBy: plainDate("2026-09-30"), sourceDescription: "Example quarterly report" });
  await promises.resolve(p.id, { outcome: "missed", resolvedOn: plainDate("2026-10-31"), resolutionSource: "Example quarterly report, October", resolutionNote: "The plant started late. https://example.com/october.pdf" });
});

describe("What changed timeline", () => {
  it("shows a score capped by a hard rule as the cap", async () => {
    const scored = (await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "CAP", name: "CAPPED EXAMPLE LTD", type: "stock", currency: "AUD" }, ALICE, "test")).id;
    const run = (total: string, verdict: string, at: string) =>
      client.query(
        `insert into score_runs (user_id, security_id, kind, template_id, template_version, as_of, total, raw_total, low, high, grade, coverage, strongest, weakest, inputs, pillars, missing, verdict, trigger, created_at)
         values ($1, $2, 'opportunity', 'opportunity', 2, '2026-12-01', $3, $3, '40', '60', 'B', 1, 'fit', 'downside', '{}', '[]', '[]', $4::jsonb, 'user', $5)`,
        [ALICE, scored, total, verdict, at],
      );
    await run("51.1", '{"score":"51.1","capped":false,"action":"not_now","reasons":[]}', "2026-12-01T00:00:00Z");
    await run("58.1", '{"score":"50","capped":true,"action":"wait_for_price","reasons":[]}', "2026-12-02T00:00:00Z");
    const { scores } = await timelineRepository(db, ALICE).rows([scored], new Date("2026-01-01T00:00:00Z"));
    expect(scores.map((r) => [r.previousTotal, r.total])).toEqual([[null, "51.1"], ["51.1", "50"]]);
  });

  it("joins thesis versions, indicator changes, claim verdicts and promises with labels and sources", async () => {
    const rows = await timelineRepository(db, ALICE).rows([securityId], new Date("2026-01-01T00:00:00Z"));
    // Three checks, but only two changes: the first result and pass -> fail.
    expect(rows.thesisChecks.map((c) => [c.previousStatus, c.status])).toEqual([
      [null, "pass"],
      ["pass", "fail"],
    ]);
    const items = buildTimeline([], rows, [securityId]);
    const byKind = (kind: string) => items.filter((i) => i.kind === kind);
    expect(byKind("thesis")).toEqual([expect.objectContaining({ title: "Your reasons, version 1, conviction 3 of 5", label: "estimate", source: "Your notes" })]);
    expect(byKind("indicator").map((i) => [i.title, i.label, i.important])).toContainEqual(["Margins: Margins hold now fails (passes before)", "estimate", true]);
    expect(byKind("claim")).toEqual([expect.objectContaining({ title: "Claim out of date: Demand will double.", label: "speculation", source: "No source (Orion's own view)", important: true })]);
    expect(byKind("promise").map((i) => [i.date, i.title, i.label])).toEqual([
      ["2026-10-31", "Promise missed: First production", "fact"],
      ["2026-03-01", "Management promised: First production (by 2026-09-30)", "guidance"],
    ]);
    expect(await timelineRepository(db, BOB).rows([securityId], new Date("2026-01-01T00:00:00Z"))).toMatchObject({ theses: [], thesisChecks: [], claimReviews: [], promises: [] });
  });

  it("counts the last week as new until marked as read, then only later changes; marking is audited", async () => {
    const today = plainDate(new Date().toISOString().slice(0, 10));
    const before = await loadCompanyTimeline(db, ALICE, securityId, today);
    expect(before.seenAt).toBeNull();
    // Promises made and broken long before they were written down fill in the record; they are not news.
    expect(before.fresh.map((i) => i.id)).toEqual(before.items.filter((i) => i.kind !== "promise").map((i) => i.id));
    expect((await loadCompanyTimeline(db, ALICE, securityId, addDays(plainDate("2026-03-02"), 366))).items.filter((i) => i.kind === "promise").map((i) => [i.title, i.detail, i.url])).toEqual([["Promise missed: First production", "The plant started late.", "https://example.com/october.pdf"]]);
    // Seen a month later, never marked: what was recorded a month ago is no longer new.
    const later = await loadCompanyTimeline(db, ALICE, securityId, addDays(today, 30));
    expect(later.items.length).toBeGreaterThan(0);
    expect(later.fresh).toEqual([]);

    const repo = timelineRepository(db, ALICE);
    await repo.markSeen(securityId, new Date(Date.now() + 1000));
    await repo.markSeen(securityId, new Date(Date.now() + 2000));
    const after = await loadCompanyTimeline(db, ALICE, securityId, today);
    expect(after.seenAt).not.toBeNull();
    expect(after.fresh).toEqual([]);
    const audit = await client.query<{ action: string }>("select action from audit_log where entity_type = 'security_seen' order by created_at");
    expect(audit.rows.map((r) => r.action)).toEqual(["create", "update"]);
    expect((await timelineRepository(db, BOB).seenAt([securityId])).size).toBe(0);
  });
});
