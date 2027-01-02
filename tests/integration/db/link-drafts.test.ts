import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { LinkDraftError, linkDraftsRepository } from "@/core/db/repositories/link-drafts";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
const PROPOSER = "Claude via the Orion connector";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;
let otherId: string;

const source = { type: "annual_report" as const, url: "https://example.com/lka/annual-report-2026.pdf", title: "Annual report 2026 (made-up)", publisher: "Link A Ltd" };

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, t, 'Link Ltd (made-up)', 'stock', 'AUD' from exchanges, unnest(array['LKA', 'LKB']) as t where code = 'ASX' order by t returning id`,
  );
  [securityId, otherId] = sec.rows.map((r) => r.id) as [string, string];
});

describe("link drafts", () => {
  it("stores proposals as pending and audited, without creating links or entities", async () => {
    const repo = linkDraftsRepository(db, ALICE);
    const { drafts, skipped } = await repo.createMany(
      [
        { securityId, relation: "supplied-by", other: { kind: "security", securityId: otherId }, category: "company_reported", source, note: "Main supplier (made-up)." },
        { securityId, relation: "exposed-to", other: { kind: "commodity", name: " Copper " }, category: "analytical_inference" },
      ],
      PROPOSER,
    );
    expect(skipped).toBe(0);
    expect(drafts.map((d) => `${d.words} ${d.otherLabel}`)).toEqual(["is supplied by ASX:LKB", "is exposed to Copper"]);
    expect(drafts.every((d) => d.status === "pending")).toBe(true);
    expect((await client.query("select id from relationships")).rows).toHaveLength(0);
    expect((await client.query("select id from entities")).rows).toHaveLength(0);
    expect((await client.query("select id from audit_log where entity_type = 'link_drafts'")).rows).toHaveLength(2);
    expect(await linkDraftsRepository(db, BOB).pending(securityId)).toEqual([]);
  });

  it("refuses every proposal when one does not fit, and says which", async () => {
    const repo = linkDraftsRepository(db, ALICE);
    await expect(
      repo.createMany(
        [
          { securityId, relation: "competes", other: { kind: "private_company", name: "Rival Pty Ltd" }, category: "speculation" },
          { securityId, relation: "competes", other: { kind: "theme", name: "Data centres" }, category: "speculation" },
          { securityId, relation: "has-director", other: { kind: "person", name: "Jane Example" }, category: "company_reported" },
        ],
        PROPOSER,
      ),
    ).rejects.toThrow(LinkDraftError);
    await expect(repo.createMany([{ securityId, relation: "competes", other: { kind: "security", securityId }, category: "speculation" }], PROPOSER)).rejects.toThrow("cannot be linked to itself");
    expect(await repo.pending(securityId)).toHaveLength(2);
  });

  it("accepts a proposal as ollie's own link, once, and discards another", async () => {
    const repo = linkDraftsRepository(db, ALICE);
    const waiting = await repo.pending(securityId);
    const copper = waiting.find((d) => d.otherLabel === "Copper");
    const supplier = waiting.find((d) => d.otherLabel === "ASX:LKB");
    expect(await linkDraftsRepository(db, BOB).accept(supplier!.id)).toBeNull();

    const linkId = await repo.accept(supplier!.id, new Date("2026-12-25T01:00:00Z"));
    expect(linkId).not.toBeNull();
    expect(await repo.accept(supplier!.id)).toBeNull();
    const links = await relationshipsRepository(db, ALICE).forSecurity(securityId);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ id: linkId, kind: "supplier_to", from: { label: "ASX:LKB" }, to: { label: "ASX:LKA" }, category: "company_reported", note: "Main supplier (made-up).", source: { url: source.url } });

    expect(await repo.discard(copper!.id)).toBe(true);
    expect(await repo.discard(copper!.id)).toBe(false);
    expect(await repo.pending(securityId)).toEqual([]);
    expect((await client.query("select id from entities")).rows).toHaveLength(0);
    const statuses = (await client.query<{ status: string; relationship_id: string | null }>("select status, relationship_id from link_drafts order by status")).rows;
    expect(statuses).toEqual([
      { status: "accepted", relationship_id: linkId },
      { status: "discarded", relationship_id: null },
    ]);
  });

  it("creates the theme or other entity only when its proposal is accepted", async () => {
    const repo = linkDraftsRepository(db, ALICE);
    const { drafts } = await repo.createMany([{ securityId, relation: "exposed-to", other: { kind: "theme", name: "Data centres" }, category: "speculation" }], PROPOSER);
    expect((await client.query("select id from entities")).rows).toHaveLength(0);
    await repo.accept(drafts[0]!.id);
    expect((await client.query<{ kind: string; name: string }>("select kind, name from entities")).rows).toEqual([{ kind: "theme", name: "Data centres" }]);
  });

  it("gives the stress test the exposures a company reports itself, while they wait (D-211)", async () => {
    const repo = linkDraftsRepository(db, ALICE);
    const exposed = (name: string, category: "company_reported" | "speculation", kind: "commodity" | "theme" = "commodity") => ({ securityId: otherId, relation: "exposed-to", other: { kind, name }, category, source });
    const { drafts } = await repo.createMany([exposed("Gold", "company_reported"), exposed("Zinc", "speculation"), exposed("Batteries", "company_reported", "theme")], PROPOSER);
    expect(await repo.reportedExposures([otherId])).toEqual([{ securityId: otherId, kind: "commodity", name: "Gold" }]);
    expect(await linkDraftsRepository(db, BOB).reportedExposures([otherId])).toEqual([]);
    for (const d of drafts) await repo.discard(d.id);
    expect(await repo.reportedExposures([otherId])).toEqual([]);
  });

  it("never reads or decides another user's drafts", async () => {
    const { drafts } = await linkDraftsRepository(db, ALICE).createMany([{ securityId, relation: "competes", other: { kind: "private_company", name: "Rival Pty Ltd" }, category: "speculation" }], PROPOSER);
    const bob = linkDraftsRepository(db, BOB);
    expect(await bob.pending()).toEqual([]);
    expect(await bob.accept(drafts[0]!.id)).toBeNull();
    expect(await bob.discard(drafts[0]!.id)).toBe(false);
    expect((await linkDraftsRepository(db, ALICE).pending(securityId)).map((d) => d.id)).toEqual([drafts[0]!.id]);
  });
});
