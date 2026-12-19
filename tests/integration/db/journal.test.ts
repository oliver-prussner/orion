import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { journalRepository } from "@/core/db/repositories/journal";
import { researchRepository } from "@/core/db/repositories/research";
import { securityMasterRepository, type SecurityRow } from "@/core/db/repositories/securities";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { researchParts } from "@/core/research/report-file";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let egx: SecurityRow;
let other: SecurityRow;
let draftId: string;
let publishedId: string;

async function importVersion(userId: string, securityId: string, hashChar: string) {
  const file = exampleResearchFile();
  return researchRepository(db, userId).importVersion({
    securityId,
    fileSha256: hashChar.repeat(64),
    aiRunId: null,
    formatVersion: 1,
    templateVersion: 1,
    asOf: file.asOf,
    summary: file.summary,
    assessment: {},
    producedBy: "test",
    sources: file.sources,
    parts: researchParts(file),
  });
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const master = securityMasterRepository(db);
  egx = await master.ensure({ exchangeCode: "ASX", ticker: "EGX", name: "Example Graphite", type: "stock", currency: "AUD" }, ALICE, "test");
  other = await master.ensure({ exchangeCode: "ASX", ticker: "OTH", name: "Other Example", type: "stock", currency: "AUD" }, ALICE, "test");
  publishedId = (await importVersion(ALICE, egx.id, "1")).id;
  await researchRepository(db, ALICE).publish(publishedId, {});
  draftId = (await importVersion(ALICE, egx.id, "2")).id;
});

describe("theses", () => {
  it("versions theses per security and returns the current one", async () => {
    const repo = journalRepository(db, ALICE);
    const first = await repo.addThesis({ securityId: egx.id, statement: "Low-cost graphite.", wouldChangeMyMind: "Study shows high costs.", researchVersionId: publishedId });
    const second = await repo.addThesis({ securityId: egx.id, statement: "Funded to production.", wouldChangeMyMind: "A deeply discounted raise.", conviction: 4 });
    expect([first.versionNumber, second.versionNumber]).toEqual([1, 2]);
    expect([first.conviction, second.conviction]).toEqual([null, 4]);
    expect((await repo.thesisHistory(egx.id)).map((t) => t.versionNumber)).toEqual([2, 1]);
    const current = await repo.currentTheses([egx.id, other.id]);
    expect(current.get(egx.id)?.id).toBe(second.id);
    expect(current.has(other.id)).toBe(false);
  });

  it("refuses changes, deletes, drafts and research on another security", async () => {
    const repo = journalRepository(db, ALICE);
    const [thesis] = await repo.thesisHistory(egx.id);
    await expect(client.query("update theses set statement = 'x' where id = $1", [thesis!.id])).rejects.toThrow(/permanent record/);
    await expect(client.query("delete from theses where id = $1", [thesis!.id])).rejects.toThrow(/permanent record/);
    await expect(repo.addThesis({ securityId: egx.id, statement: "s", wouldChangeMyMind: "w", researchVersionId: draftId })).rejects.toThrow();
    await expect(repo.addThesis({ securityId: other.id, statement: "s", wouldChangeMyMind: "w", researchVersionId: publishedId })).rejects.toThrow();
    await expect(repo.addThesis({ securityId: egx.id, statement: "  ", wouldChangeMyMind: "w" })).rejects.toThrow();
  });
});

describe("decisions", () => {
  it("records decisions linked to published research and a thesis, newest first", async () => {
    const repo = journalRepository(db, ALICE);
    const [thesis] = await repo.thesisHistory(egx.id);
    await repo.recordDecision({ securityId: egx.id, action: "watch", decidedOn: "2026-11-01", reasons: "Wait for the study." });
    const buy = await repo.recordDecision({ securityId: egx.id, action: "buy", decidedOn: "2026-12-16", reasons: "Study de-risks it.", researchVersionId: publishedId, thesisId: thesis!.id });
    expect((await repo.decisions(egx.id)).map((d) => d.action)).toEqual(["buy", "watch"]);
    await expect(client.query("update investment_decisions set reasons = 'x' where id = $1", [buy.id])).rejects.toThrow(/permanent record/);
    await expect(client.query("delete from investment_decisions where id = $1", [buy.id])).rejects.toThrow(/permanent record/);
    await expect(repo.recordDecision({ securityId: egx.id, action: "buy", decidedOn: "2026-12-16", reasons: "r", researchVersionId: draftId })).rejects.toThrow();
    await expect(repo.recordDecision({ securityId: other.id, action: "buy", decidedOn: "2026-12-16", reasons: "r", thesisId: thesis!.id })).rejects.toThrow();
  });
});

describe("notes", () => {
  it("adds and deletes notes, and keeps a note when its draft research is deleted", async () => {
    const repo = journalRepository(db, ALICE);
    const note = await repo.addNote({ securityId: egx.id, body: "Check the offtake terms.", researchVersionId: draftId });
    await repo.addNote({ securityId: egx.id, body: "AGM in November." });
    expect(await repo.notes(egx.id)).toHaveLength(2);
    await researchRepository(db, ALICE).deleteDraft(draftId);
    expect((await repo.notes(egx.id)).find((n) => n.id === note.id)?.researchVersionId).toBeNull();
    expect(await repo.deleteNote(note.id)).toBe(true);
    expect(await repo.notes(egx.id)).toHaveLength(1);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'research_notes' and action = 'delete'");
    expect(audit.rows[0]!.n).toBe(1);
  });
});

describe("journal user scope", () => {
  it("never shows or links one user's journal to another", async () => {
    const bob = journalRepository(db, BOB);
    expect(await bob.thesisHistory(egx.id)).toEqual([]);
    expect((await bob.currentTheses([egx.id])).size).toBe(0);
    expect(await bob.decisions(egx.id)).toEqual([]);
    expect(await bob.notes(egx.id)).toEqual([]);
    const [aliceNote] = await journalRepository(db, ALICE).notes(egx.id);
    expect(await bob.deleteNote(aliceNote!.id)).toBe(false);
    await expect(bob.recordDecision({ securityId: egx.id, action: "buy", decidedOn: "2026-12-16", reasons: "r", researchVersionId: publishedId })).rejects.toThrow();
    const rows = await asUser(client, BOB, (tx) => tx.query("select * from theses"));
    expect(rows.rows).toEqual([]);
  });
});
