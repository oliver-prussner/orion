import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { evidenceRepository } from "@/core/db/repositories/evidence";
import { evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { aiRunsRepository } from "@/core/db/repositories/ai-runs";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { importResearchFile } from "@/core/research/import";
import type { SourceCheck } from "@/core/sources/check-url";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const meta = {
  type: "website" as const,
  title: "Made-up company page",
  publisher: "Test Resources Ltd",
  publishedOn: "2026-08-28",
  retrievedAt: new Date("2026-12-16T07:00:00Z"),
  url: "https://example.com/report",
};

const reachable: SourceCheck = {
  outcome: "reachable",
  httpStatus: 200,
  finalUrl: "https://example.com/report",
  contentType: "text/html",
  bytesRead: 1200,
  sha256: "a".repeat(64),
  truncated: false,
  note: "Fetched.",
  text: "Revenue $123.4m",
};
const missing: SourceCheck = { ...reachable, outcome: "not_found", httpStatus: 404, sha256: null, bytesRead: 0, note: "The page returned 404.", text: null };

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let sourceId: string;
let claimId: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const repo = evidenceRepository(db, ALICE);
  const source = await repo.insertSource(meta);
  sourceId = source.id;
  const claim = await repo.insertClaim({ text: "Revenue was $123.4 million in FY2026.", category: "company_reported", sourceId, excerpt: "Revenue $123.4m", period: "FY2026" });
  claimId = claim.id;
});

describe("evidence checks", () => {
  it("records source checks and returns the latest per source", async () => {
    const repo = evidenceChecksRepository(db, ALICE);
    await repo.recordSourceCheck(sourceId, missing, { found: 0, checked: 0 }, new Date("2026-12-17T00:00:00Z"));
    const row = await repo.recordSourceCheck(sourceId, reachable, { found: 1, checked: 1 }, new Date("2026-12-18T00:00:00Z"));
    expect(row).toMatchObject({ outcome: "reachable", httpStatus: 200, excerptsFound: 1, excerptsChecked: 1 });
    const latest = await repo.latestSourceChecks([sourceId]);
    expect(latest.get(sourceId)?.outcome).toBe("reachable");
    expect(await repo.latestSourceChecks([])).toEqual(new Map());
  });

  it("does not record a check on another user's source", async () => {
    expect(await evidenceChecksRepository(db, BOB).recordSourceCheck(sourceId, reachable, { found: 0, checked: 0 })).toBeNull();
    expect((await evidenceChecksRepository(db, BOB).latestSourceChecks([sourceId])).size).toBe(0);
  });

  it("records claim reviews with an audit entry, latest verdict wins", async () => {
    const repo = evidenceChecksRepository(db, ALICE);
    expect(await repo.reviewClaim(claimId, "checked", null, new Date("2026-12-18T00:00:00Z"))).toBe(true);
    expect(await repo.reviewClaim(claimId, "outdated", "  FY2027 results are out ", new Date("2026-12-19T00:00:00Z"))).toBe(true);
    const latest = await repo.latestClaimReviews([claimId]);
    expect(latest.get(claimId)).toMatchObject({ verdict: "outdated", note: "FY2027 results are out" });
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'claim_reviews' and user_id = $1", [ALICE]);
    expect(audit.rows[0]?.n).toBe(2);
  });

  it("does not let another user review a claim", async () => {
    expect(await evidenceChecksRepository(db, BOB).reviewClaim(claimId, "conflicting")).toBe(false);
  });

  it("keeps checks and reviews private and append-only under row-level security", async () => {
    const bobReviews = await asUser(client, BOB, (tx) => tx.query("select * from claim_reviews"));
    expect(bobReviews.rows).toHaveLength(0);
    const bobChecks = await asUser(client, BOB, (tx) => tx.query("select * from source_checks"));
    expect(bobChecks.rows).toHaveLength(0);
    const updated = await asUser(client, ALICE, (tx) => tx.query("update claim_reviews set verdict = 'checked'"));
    expect(updated.affectedRows).toBe(0);
    const deleted = await asUser(client, ALICE, (tx) => tx.query("delete from source_checks"));
    expect(deleted.affectedRows).toBe(0);
    const aliceChecks = await asUser(client, ALICE, (tx) => tx.query("select * from source_checks"));
    expect(aliceChecks.rows).toHaveLength(2);
  });
});

describe("claim checks (issue #238)", () => {
  it("saves drafts for owned claims only, and accepting records ollie's review", async () => {
    const repo = evidenceChecksRepository(db, ALICE);
    const { saved, unknownClaims } = await repo.saveClaimChecks(
      [
        { claimId, verdict: "contradicted", excerpt: "Revenue $120.0m", sourceReadOn: "2026-12-19", note: null },
        { claimId: "00000000-0000-4000-8000-0000000000ff", verdict: "not_found", excerpt: null, sourceReadOn: "2026-12-19", note: null },
      ],
      "Claude via the Orion connector",
      new Date("2026-12-19T02:00:00Z"),
    );
    expect(saved).toHaveLength(1);
    expect(unknownClaims).toEqual(["00000000-0000-4000-8000-0000000000ff"]);
    expect((await repo.latestClaimChecks([claimId])).get(claimId)).toMatchObject({ verdict: "contradicted", status: "pending" });

    expect(await evidenceChecksRepository(db, BOB).acceptClaimCheck(saved[0]!.id)).toBe(false);
    expect(await repo.acceptClaimCheck(saved[0]!.id, new Date("2026-12-20T00:00:00Z"))).toBe(true);
    expect(await repo.acceptClaimCheck(saved[0]!.id)).toBe(false);
    const review = (await repo.latestClaimReviews([claimId])).get(claimId);
    expect(review).toMatchObject({ verdict: "conflicting" });
    expect(review!.note).toContain("contradicted by the source");
  });

  it("refuses a verdict without its passage, and leaves dismissed checks out", async () => {
    const repo = evidenceChecksRepository(db, ALICE);
    await expect(repo.saveClaimChecks([{ claimId, verdict: "supported", excerpt: null, sourceReadOn: "2026-12-19", note: null }], "Claude")).rejects.toThrow();
    const { saved } = await repo.saveClaimChecks([{ claimId, verdict: "not_found", excerpt: null, sourceReadOn: "2026-12-21", note: "Page moved." }], "Claude", new Date("2026-12-21T00:00:00Z"));
    expect(await repo.dismissClaimCheck(saved[0]!.id)).toBe(true);
    expect((await repo.latestClaimChecks([claimId])).get(claimId)).toMatchObject({ verdict: "contradicted", status: "accepted" });
  });

  it("records outcomes of forward-looking claims only, audited, and builds each publisher's track record", async () => {
    const evidence = evidenceRepository(db, ALICE);
    const guidance = await evidence.insertClaim({ text: "FY2027 revenue of $150 million expected.", category: "company_guidance", sourceId, excerpt: null, period: "FY2027" });
    const repo = evidenceChecksRepository(db, ALICE);
    await expect(repo.recordClaimOutcome({ claimId, outcome: "right", resolvedOn: "2027-08-28", evidence: "FY2027 results" })).rejects.toThrow(/Only guidance/);
    await expect(repo.recordClaimOutcome({ claimId: guidance.id, outcome: "right", resolvedOn: "2027-08-28", evidence: "   " })).rejects.toThrow(/what showed it/);
    await expect(evidenceChecksRepository(db, BOB).recordClaimOutcome({ claimId: guidance.id, outcome: "wrong", resolvedOn: "2027-08-28", evidence: "x" })).rejects.toThrow(/No such claim/);
    await repo.recordClaimOutcome({ claimId: guidance.id, outcome: "wrong", resolvedOn: "2027-08-20", evidence: "Early estimate" }, new Date("2027-08-20T00:00:00Z"));
    await repo.recordClaimOutcome({ claimId: guidance.id, outcome: "partly", resolvedOn: "2027-08-28", evidence: "FY2027 results: revenue $140 million" }, new Date("2027-08-28T00:00:00Z"));
    expect((await repo.latestClaimOutcomes([guidance.id])).get(guidance.id)).toMatchObject({ outcome: "partly", evidence: "FY2027 results: revenue $140 million" });
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'claim_outcomes' and user_id = $1", [ALICE]);
    expect(audit.rows[0]?.n).toBe(2);
    const rows = await repo.trackRecordRows();
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ claimId, category: "company_reported", publisher: "Test Resources Ltd", verdict: "conflicting", outcome: null }),
        expect.objectContaining({ claimId: guidance.id, text: "FY2027 revenue of $150 million expected.", category: "company_guidance", publisher: "Test Resources Ltd", verdict: null, outcome: "partly" }),
      ]),
    );
    expect(await evidenceChecksRepository(db, BOB).trackRecordRows()).toEqual([]);
    const bobOutcomes = await asUser(client, BOB, (tx) => tx.query("select * from claim_outcomes"));
    expect(bobOutcomes.rows).toHaveLength(0);
  });
});

describe("accepting every check that matches (D-091)", () => {
  it("accepts only the matching checks that were shown, and leaves ollie's own verdicts and other users alone", async () => {
    const deps = { research: researchRepository(db, ALICE), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, ALICE) };
    const { version } = await importResearchFile(deps, ALICE, JSON.stringify(exampleResearchFile()), "egx.json");
    const view = await deps.research.getVersion(version.id);
    const made = [...new Map(view!.sections.flatMap((s) => s.claims).map((c) => [c.id, c])).values()].slice(0, 5);
    expect(made).toHaveLength(5);
    const [match, later, wrong, overruled, notShown] = made as [(typeof made)[0], (typeof made)[0], (typeof made)[0], (typeof made)[0], (typeof made)[0]];
    const repo = evidenceChecksRepository(db, ALICE);
    const check = (id: string, verdict: "supported" | "contradicted") => ({ claimId: id, verdict, excerpt: "Made-up passage", sourceReadOn: "2026-12-28", note: null });
    const { saved } = await repo.saveClaimChecks([check(match.id, "supported"), check(later.id, "supported"), check(wrong.id, "contradicted"), check(overruled.id, "supported"), check(notShown.id, "supported")], "Claude", new Date("2026-12-28T00:00:00Z"));
    await repo.reviewClaim(overruled.id, "outdated", null, new Date("2026-12-28T01:00:00Z"));
    // A newer reading that disagrees replaces the first one.
    await repo.saveClaimChecks([check(later.id, "contradicted")], "Claude", new Date("2026-12-28T02:00:00Z"));

    const waiting = await repo.waitingClaimChecks();
    expect(new Map(waiting.map((w) => [w.ref, w.verdict]))).toEqual(new Map([[match.ref, "supported"], [later.ref, "contradicted"], [wrong.ref, "contradicted"], [notShown.ref, "supported"]]));
    expect(waiting[0]).toMatchObject({ kind: "research", versionId: version.id, securityId: view!.security.id });
    expect(await evidenceChecksRepository(db, BOB).waitingClaimChecks()).toEqual([]);

    const shown = saved.filter((c) => c.claimId !== notShown.id).map((c) => c.id);
    expect(await evidenceChecksRepository(db, BOB).acceptSupportedChecks(shown)).toBe(0);
    expect(await repo.acceptSupportedChecks(shown, new Date("2026-12-29T00:00:00Z"))).toBe(1);
    expect(await repo.acceptSupportedChecks(shown)).toBe(0);
    const reviews = await repo.latestClaimReviews(made.map((c) => c.id));
    expect(reviews.get(match.id)).toMatchObject({ verdict: "checked", note: "Claude: supported by the source (read 2026-12-28)." });
    expect(reviews.get(overruled.id)?.verdict).toBe("outdated");
    expect([later, wrong, notShown].map((c) => reviews.has(c.id))).toEqual([false, false, false]);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_id = $1 or entity_id = $2", [saved.find((c) => c.claimId === match.id)!.id, reviews.get(match.id)!.id]);
    expect(audit.rows[0]?.n).toBe(3);
  });

  it("accepts more than a thousand at once, and drops claims of a version that a newer one replaced", async () => {
    const deps = { research: researchRepository(db, BOB), securities: securityMasterRepository(db), aiRuns: aiRunsRepository(db, BOB) };
    const { version: old } = await importResearchFile(deps, BOB, JSON.stringify(exampleResearchFile()), "one.json");
    const repo = evidenceChecksRepository(db, BOB);
    // 1,200 more claims in the first section, each with a check that found it.
    await client.query("insert into claims (user_id, text, category) select $1, 'Made-up claim ' || n, 'analytical_inference' from generate_series(1, 1200) n", [BOB]);
    await client.query(
      `insert into claim_links (user_id, claim_id, research_section_id, ref)
       select $1, id, (select id from research_sections where version_id = $2 limit 1), 'C' || (1000 + substring(text from '[0-9]+$')::int) from claims where user_id = $1 and text like 'Made-up claim %'`,
      [BOB, old.id],
    );
    await client.query(
      "insert into claim_checks (user_id, claim_id, verdict, excerpt, source_read_on, checked_by) select $1, id, 'supported', 'Made-up passage', '2026-12-28', 'Claude' from claims where user_id = $1 and text like 'Made-up claim %'",
      [BOB],
    );
    const shown = (await repo.waitingClaimChecks()).map((c) => c.checkId);
    expect(shown).toHaveLength(1200);

    const { version: newer } = await importResearchFile(deps, BOB, JSON.stringify({ ...exampleResearchFile(), summary: "A made-up update." }), "two.json");
    expect(newer.versionNumber).toBe(old.versionNumber + 1);
    expect(await repo.waitingClaimChecks()).toEqual([]);
    expect(await repo.acceptSupportedChecks(shown)).toBe(0);

    await deps.research.deleteDraft(newer.id);
    expect(await repo.acceptSupportedChecks(shown)).toBe(1200);
    expect(await repo.waitingClaimChecks()).toEqual([]);
  });
});
