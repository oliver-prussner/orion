import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { evidenceRepository } from "@/core/db/repositories/evidence";
import { InMemoryDocumentStorage, registerDocument } from "@/core/sources";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const pdf = new TextEncoder().encode("%PDF-1.7 made-up annual report");
const meta = {
  type: "annual_report" as const,
  title: "Test Resources Ltd Annual Report 2026",
  publisher: "Test Resources Ltd",
  publishedOn: "2026-08-28",
  retrievedAt: new Date("2026-12-16T07:00:00Z"),
  periodCovered: "FY2026",
};

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

describe("evidence store", () => {
  it("stores a document once and records its source", async () => {
    const storage = new InMemoryDocumentStorage();
    const deps = { userId: ALICE, repo: evidenceRepository(db, ALICE), storage };
    const first = await registerDocument(deps, { bytes: pdf, contentType: "application/pdf", metadata: meta });
    const again = await registerDocument(deps, { bytes: pdf, contentType: "application/pdf", metadata: meta });
    expect(first.created).toBe(true);
    expect(again).toMatchObject({ created: false, source: { id: first.source.id } });
    expect(first.source).toMatchObject({ userId: ALICE, byteSize: pdf.byteLength, contentType: "application/pdf" });
    expect(first.source.storagePath).toMatch(new RegExp(`^${ALICE}/[0-9a-f]{64}\\.pdf$`));
    expect(storage.files.size).toBe(1);
  });

  it("requires a source for factual claims but not for assumptions", async () => {
    const repo = evidenceRepository(db, ALICE);
    const source = await repo.insertSource({ ...meta, title: "Web page", type: "website", url: "https://example.com/report" });
    const reported = await repo.insertClaim({
      text: "Revenue was $123.4 million in FY2026.",
      category: "company_reported",
      sourceId: source.id,
      excerpt: "Revenue $123.4m",
      page: 12,
      period: "FY2026",
    });
    expect(reported.status).toBe("current");
    await repo.insertClaim({ text: "Assume 5% revenue growth.", category: "orion_assumption" });
    await expect(repo.insertClaim({ text: "Revenue grew 10%.", category: "verified_fact" })).rejects.toThrow();
  });

  it("rejects a source with nowhere to find it and a blank claim", async () => {
    const repo = evidenceRepository(db, ALICE);
    await expect(repo.insertSource({ ...meta, title: "Nowhere" })).rejects.toThrow();
    await expect(repo.insertClaim({ text: "   ", category: "speculation" })).rejects.toThrow();
  });

  it("does not let a claim cite another user's source", async () => {
    const aliceSource = await evidenceRepository(db, ALICE).insertSource({ ...meta, type: "news", url: "https://example.com/a" });
    await expect(
      evidenceRepository(db, BOB).insertClaim({ text: "x", category: "verified_fact", sourceId: aliceSource.id }),
    ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/does not belong/) } });
  });

  it("keeps each user's sources private", async () => {
    const bobRepo = evidenceRepository(db, BOB);
    const aliceSource = await evidenceRepository(db, ALICE).insertSource({ ...meta, type: "news", url: "https://example.com/b" });
    expect(await bobRepo.getSource(aliceSource.id)).toBeNull();
    const seen = await asUser(client, BOB, (tx) => tx.query("select * from sources"));
    expect(seen.rows).toHaveLength(0);
    await expect(
      asUser(client, BOB, (tx) =>
        tx.query(`insert into sources (user_id, type, title, publisher, url, retrieved_at) values ($1, 'news', 't', 'p', 'https://x', now())`, [ALICE]),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
