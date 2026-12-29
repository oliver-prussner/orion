import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { loadCalendar } from "@/core/catalysts/load";
import { plainDate } from "@/core/finance";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { importResearchFile, ResearchImportError } from "@/core/research/import";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const deps = (userId: string) => ({
  research: researchRepository(db, userId),
  securities: securityMasterRepository(db),
  aiRuns: aiRunsRepository(db, userId),
});

/** The example file, changed slightly so each import has its own hash. */
function fileText(change: (f: ReturnType<typeof exampleResearchFile>) => void = () => {}) {
  const file = exampleResearchFile();
  change(file);
  return JSON.stringify(file);
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

describe("research import", () => {
  it("stores a draft with sections, claims linked by marker, sources and the AI run", async () => {
    const { version, warnings } = await importResearchFile(deps(ALICE), ALICE, fileText(), "egx.json");
    expect(version).toMatchObject({ versionNumber: 1, status: "draft", asOf: "2026-12-16", producedBy: "claude.ai, Claude Opus 5.5" });
    expect(warnings.length).toBeGreaterThan(0);

    const view = await researchRepository(db, ALICE).getVersion(version.id);
    expect(view!.security).toMatchObject({ ticker: "EGX", exchange: "ASX" });
    // Structured analyst fields (issue #248) are kept with the version.
    expect(view!.version.analyst).toMatchObject({ catalysts: [{ date: "2027-03-01", certainty: "expected" }] });
    expect(view!.sections.map((s) => s.key)).toEqual([
      "business",
      "competitive_advantages",
      "management",
      "financials",
      "industry",
      "growth_and_risks",
      "why_this_could_fail",
      "assessment",
    ]);
    const business = view!.sections[0]!;
    expect(business.claims.map((c) => [c.ref, c.category, c.status, c.source?.url ?? null])).toEqual([
      ["C1", "company_reported", "unverified", "https://example.com/egx/annual-report-2026.pdf"],
      ["C2", "company_reported", "unverified", "https://example.com/egx/annual-report-2026.pdf"],
    ]);
    expect(business.claims[0]).toMatchObject({ excerpt: "100% owned flagship project", page: 4, figure: null });
    // A reported figure is kept for the statement audit (issue #239).
    expect(business.claims[1]).toMatchObject({ period: "FY2026", figure: { line: "revenue", value: "0", unit: "millions", currency: "AUD" } });
    expect(view!.sections[6]!.claims.map((c) => c.category)).toEqual(["analytical_inference", "speculation"]);

    const run = await aiRunsRepository(db, ALICE).get(version.aiRunId!);
    expect(run).toMatchObject({ origin: "manual_import", promptId: "research.company-report", status: "succeeded", costUsd: "0" });
    const sources = await client.query<{ n: number }>("select count(*)::int as n from sources where user_id = $1", [ALICE]);
    expect(sources.rows[0]!.n).toBe(2);
  });

  it("refuses the same file twice and an invalid file, and numbers later versions", async () => {
    await expect(importResearchFile(deps(ALICE), ALICE, fileText(), "again.json")).rejects.toThrow("imported before (version 1)");
    const bad = fileText((f) => (f.sections.assessment.ratings = []));
    await expect(importResearchFile(deps(ALICE), ALICE, bad, "bad.json")).rejects.toMatchObject({
      name: "ResearchImportError",
      problems: expect.arrayContaining([expect.stringContaining("must rate")]),
    } satisfies Partial<ResearchImportError>);
    const second = await importResearchFile(deps(ALICE), ALICE, fileText((f) => (f.summary = "Second look.")), "v2.json");
    expect(second.version.versionNumber).toBe(2);
    // Nothing was published yet, so this is not a refresh.
    expect(second.version.refreshesVersionId).toBeNull();
    // Sources at the same URL are reused, not duplicated.
    const sources = await client.query<{ n: number }>("select count(*)::int as n from sources where user_id = $1", [ALICE]);
    expect(sources.rows[0]!.n).toBe(2);
  });

  it("records the company-type playbook the file followed, and none for files without one", async () => {
    const { version } = await importResearchFile(
      deps(ALICE),
      ALICE,
      fileText((f) => Object.assign(f, { security: { ...f.security, code: "PBK" }, playbook: { id: "explorer", version: 1 } })),
      "egx-playbook.json",
    );
    expect(version).toMatchObject({ playbookId: "explorer", playbookVersion: 1 });
    const { version: plain } = await importResearchFile(deps(ALICE), ALICE, fileText((f) => Object.assign(f, { security: { ...f.security, code: "PBL" } })), "egx-plain.json");
    expect(plain).toMatchObject({ playbookId: null, playbookVersion: null });
    await expect(client.query("update research_versions set playbook_id = 'bank' where id = $1", [plain.id])).rejects.toThrow(/research_versions_playbook/);
  });

  it("adds a US listing to the security master", async () => {
    const { version } = await importResearchFile(
      deps(ALICE),
      ALICE,
      fileText((f) => (f.security = { exchange: "NASDAQ", code: "EXMP", name: "Example Software Inc (made-up)" })),
      "us.json",
    );
    const view = await researchRepository(db, ALICE).getVersion(version.id);
    expect(view!.security).toMatchObject({ ticker: "EXMP", exchange: "NASDAQ" });
  });
});

describe("publishing and immutability", () => {
  it("publishes a draft, then refuses changes to it, its sections and its claims' wording", async () => {
    const repo = researchRepository(db, ALICE);
    const reports = await repo.listReports();
    const egx = reports.find((r) => r.security.ticker === "EGX")!;
    const first = egx.versions.find((v) => v.versionNumber === 1)!;
    const { security } = (await repo.getVersion(first.id))!;
    const coming = (userId: string) => loadCalendar(db, userId, plainDate("2026-12-20"), plainDate("2027-03-01"), plainDate("2027-03-01"), { securityIds: [security.id] });
    // A draft's dates stay off the calendar until ollie accepts it (D-138).
    expect(await coming(ALICE)).toEqual([]);
    const published = await repo.publish(first.id, { reviewDueOn: "2027-06-30", now: new Date("2026-12-16T09:00:00Z") });
    expect(await coming(ALICE)).toMatchObject([{ kind: "other", eventDate: "2027-03-01", confirmed: false, manual: false, sourceDescription: expect.stringMatching(/^Your accepted research of/) }]);
    expect(await coming(BOB)).toEqual([]);
    expect(published).toMatchObject({ status: "published", reviewDueOn: "2027-06-30", changeSummary: null });
    await expect(repo.publish(first.id, {})).rejects.toThrow("already accepted");

    await expect(client.query("update research_versions set summary = 'edited' where id = $1", [first.id])).rejects.toThrow(/published/);
    await expect(client.query("delete from research_versions where id = $1", [first.id])).rejects.toThrow(/published/);
    await expect(client.query("update research_sections set body = 'edited' where version_id = $1", [first.id])).rejects.toThrow(/published/);
    await expect(client.query("delete from research_sections where version_id = $1", [first.id])).rejects.toThrow(/published/);
    await expect(repo.deleteDraft(first.id)).rejects.toThrow("cannot be deleted");

    const view = await repo.getVersion(first.id);
    const claimId = view!.sections[0]!.claims[0]!.id;
    await expect(client.query("update claims set text = 'edited' where id = $1", [claimId])).rejects.toThrow(/published research/);
    await client.query("update claims set status = 'outdated' where id = $1", [claimId]);
    await client.query("update research_versions set review_due_on = '2027-03-31' where id = $1", [first.id]);
  });

  it("needs a change summary to publish a later version and a future review date", async () => {
    const repo = researchRepository(db, ALICE);
    const egx = (await repo.listReports()).find((r) => r.security.ticker === "EGX")!;
    const second = egx.versions.find((v) => v.versionNumber === 2)!;
    await expect(repo.publish(second.id, {})).rejects.toThrow("Say what changed");
    await expect(repo.publish(second.id, { changeSummary: "x", reviewDueOn: "2026-12-01", now: new Date("2026-12-16T00:00:00Z") })).rejects.toThrow("future");
    const row = await repo.publish(second.id, { changeSummary: "Updated the summary after the AGM." });
    expect(row.changeSummary).toBe("Updated the summary after the AGM.");
  });

  it("deletes a draft with its claims, and the report when nothing is left", async () => {
    const repo = researchRepository(db, ALICE);
    const us = (await repo.listReports()).find((r) => r.security.ticker === "EXMP")!;
    const before = await client.query<{ n: number }>("select count(*)::int as n from claims where user_id = $1", [ALICE]);
    expect(await repo.deleteDraft(us.versions[0]!.id)).toBe(true);
    const after = await client.query<{ n: number }>("select count(*)::int as n from claims where user_id = $1", [ALICE]);
    expect(before.rows[0]!.n - after.rows[0]!.n).toBe(11);
    expect((await repo.listReports()).some((r) => r.security.ticker === "EXMP")).toBe(false);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'research_versions' and action = 'delete'");
    expect(audit.rows[0]!.n).toBe(1);
  });

  it("reports research status per security, including review due", async () => {
    const repo = researchRepository(db, ALICE);
    const egx = (await repo.listReports()).find((r) => r.security.ticker === "EGX")!;
    const other = "00000000-0000-4000-8000-0000000000ff";
    const statuses = await repo.statusBySecurity([egx.security.id, other], "2026-12-16");
    expect(statuses.get(egx.security.id)).toMatchObject({ status: "published" });
    expect(statuses.get(other)).toEqual({ status: "none" });
    const v2 = egx.versions.find((v) => v.versionNumber === 2)!;
    await client.query("update research_versions set review_due_on = '2026-12-10' where id = $1", [v2.id]);
    expect((await repo.statusBySecurity([egx.security.id], "2026-12-16")).get(egx.security.id)).toMatchObject({ status: "review_due", versionId: v2.id });
  });

  it("links a version imported after publication to the latest published version (a refresh)", async () => {
    const repo = researchRepository(db, ALICE);
    const egx = (await repo.listReports()).find((r) => r.security.ticker === "EGX")!;
    const v2 = egx.versions.find((v) => v.versionNumber === 2)!;
    const third = await importResearchFile(deps(ALICE), ALICE, fileText((f) => (f.summary = "Refreshed after results.")), "v3.json");
    expect(third.version).toMatchObject({ versionNumber: 3, status: "draft", refreshesVersionId: v2.id });
    // The published version it refreshes cannot be removed while linked, and stays published.
    await expect(client.query("delete from research_versions where id = $1", [v2.id])).rejects.toThrow();
    expect((await repo.statusBySecurity([egx.security.id], "2026-12-16")).get(egx.security.id)).toMatchObject({ versionId: v2.id });
  });
});

describe("research user scope", () => {
  it("never shows one user's research to another", async () => {
    const alice = researchRepository(db, ALICE);
    const bob = researchRepository(db, BOB);
    const version = (await alice.listReports())[0]!.versions[0]!;
    expect(await bob.listReports()).toEqual([]);
    expect(await bob.getVersion(version.id)).toBeNull();
    await expect(bob.publish(version.id, {})).rejects.toThrow("not found");
    const rows = await asUser(client, BOB, (tx) => tx.query("select * from research_versions"));
    expect(rows.rows).toEqual([]);
  });
});

describe("aged claims (issue #251)", () => {
  it("counts sourced claims of the latest published version whose sources are older than the cutoff", async () => {
    const repo = researchRepository(db, ALICE);
    // The example file cites sources published 2026-09-30 and 2026-11-10.
    const aged = await repo.agedClaims("2026-10-31");
    const egx = aged.find((a) => a.oldestSourceOn === "2026-09-30");
    expect(egx).toBeDefined();
    expect(egx!.agedClaims).toBeGreaterThan(0);
    expect(egx!.agedClaims).toBeLessThan(egx!.sourcedClaims);
    const latest = (await repo.listReports()).find((r) => r.security.id === egx!.securityId)!.versions.filter((v) => v.status === "published");
    expect(egx!.versionNumber).toBe(Math.max(...latest.map((v) => v.versionNumber)));
    expect(await repo.agedClaims("2026-01-01")).toEqual([]);
    expect(await repo.agedClaims("2026-10-31", [])).toEqual([]);
    expect(await researchRepository(db, BOB).agedClaims("2027-12-31")).toEqual([]);
    // Every sourced claim counts once the cutoff passes the newest source.
    const all = await repo.agedClaims("2026-12-31", [egx!.securityId]);
    expect(all).toEqual([expect.objectContaining({ agedClaims: egx!.sourcedClaims, sourcedClaims: egx!.sourcedClaims })]);
  });
});
