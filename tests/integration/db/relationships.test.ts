import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { relationshipsRepository, RelationshipError } from "@/core/db/repositories/relationships";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};

// Made-up companies only.
beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const master = securityMasterRepository(db);
  for (const ticker of ["RLA", "RLB", "RLC", "RLD"]) {
    const s = await master.ensure({ exchangeCode: "ASX", ticker, name: `Example ${ticker} Ltd`, type: "stock", currency: "AUD" }, ALICE, "test");
    ids[ticker] = s.id;
  }
});

const source = { type: "annual_report" as const, title: "Example RLA Annual Report 2026", publisher: "Example RLA Ltd", url: "https://example.com/rla-2026.pdf", publishedOn: "2026-08-20" };

describe("relationships", () => {
  it("records sourced links and shows them from both sides", async () => {
    const repo = relationshipsRepository(db, ALICE);
    const view = await repo.add({ kind: "supplier_to", from: { securityId: ids.RLA! }, to: { securityId: ids.RLB! }, category: "company_reported", source, validFrom: "2025-07-01" });
    expect(view).toMatchObject({ kind: "supplier_to", from: { label: "ASX:RLA" }, to: { label: "ASX:RLB" }, validFrom: "2025-07-01", validTo: null, source: { url: source.url } });
    expect((await repo.forSecurity(ids.RLB!)).map((r) => r.id)).toEqual([view.id]);

    const audit = await client.query<{ action: string }>("select action from audit_log where entity_type = 'relationships' and entity_id = $1", [view.id]);
    expect(audit.rows).toEqual([{ action: "create" }]);
  });

  it("needs a source for a fact, but not for Orion's own inference", async () => {
    const repo = relationshipsRepository(db, ALICE);
    await expect(repo.add({ kind: "competitor_of", from: { securityId: ids.RLA! }, to: { securityId: ids.RLC! }, category: "verified_fact" })).rejects.toThrow(RelationshipError);
    const view = await repo.add({ kind: "competitor_of", from: { securityId: ids.RLA! }, to: { securityId: ids.RLC! }, category: "analytical_inference", note: "Same customers." });
    expect(view.source).toBeNull();
  });

  it("checks the kind of each side", async () => {
    const repo = relationshipsRepository(db, ALICE);
    const lithium = await repo.ensureEntity({ kind: "commodity", name: "Lithium" });
    const person = await repo.ensureEntity({ kind: "person", name: "Alex Example" });
    await expect(repo.add({ kind: "director_of", from: { securityId: ids.RLA! }, to: { entityId: person.id }, category: "speculation" })).rejects.toThrow("A director link");
    await expect(repo.add({ kind: "exposed_to", from: { securityId: ids.RLA! }, to: { entityId: person.id }, category: "speculation" })).rejects.toThrow("An exposure link");
    await expect(repo.add({ kind: "supplier_to", from: { securityId: ids.RLA! }, to: { entityId: lithium.id }, category: "speculation" })).rejects.toThrow("join two companies");
    await expect(repo.add({ kind: "competitor_of", from: { securityId: ids.RLA! }, to: { securityId: ids.RLA! }, category: "speculation" })).rejects.toThrow("itself");
  });

  it("finds related companies directly and through a shared theme or director", async () => {
    const repo = relationshipsRepository(db, ALICE);
    const lithium = await repo.ensureEntity({ kind: "commodity", name: "lithium" });
    expect(lithium.name).toBe("Lithium");
    const person = await repo.ensureEntity({ kind: "person", name: "Alex Example" });
    await repo.add({ kind: "exposed_to", from: { securityId: ids.RLA! }, to: { entityId: lithium.id }, category: "analytical_inference" });
    await repo.add({ kind: "exposed_to", from: { securityId: ids.RLD! }, to: { entityId: lithium.id }, category: "analytical_inference" });
    await repo.add({ kind: "director_of", from: { entityId: person.id }, to: { securityId: ids.RLA! }, category: "company_reported", source });

    expect(await repo.relatedSecurities(ids.RLA!)).toEqual([
      { securityId: ids.RLB, label: "ASX:RLB", via: "supplies" },
      { securityId: ids.RLC, label: "ASX:RLC", via: "competes with" },
      { securityId: ids.RLD, label: "ASX:RLD", via: "linked through Lithium" },
    ]);
    expect(await repo.relatedSecurities(ids.RLB!)).toEqual([{ securityId: ids.RLA, label: "ASX:RLA", via: "is supplied by" }]);
    expect((await repo.forEntity(lithium.id)).map((r) => r.from.label).sort()).toEqual(["ASX:RLA", "ASX:RLD"]);
  });

  it("ends a link without deleting it, and ended links no longer relate companies", async () => {
    const repo = relationshipsRepository(db, ALICE);
    const [supply] = (await repo.forSecurity(ids.RLB!)).filter((r) => r.kind === "supplier_to");
    await expect(repo.end(supply!.id, "2025-01-01")).rejects.toThrow("before the link started");
    await repo.end(supply!.id, "2026-11-30");
    await expect(repo.end(supply!.id, "2026-12-01")).rejects.toThrow("already ended");
    expect((await repo.forSecurity(ids.RLB!))[0]).toMatchObject({ validTo: "2026-11-30" });
    expect(await repo.relatedSecurities(ids.RLB!)).toEqual([]);
  });

  it("keeps each user's entities and links to themselves", async () => {
    const bob = relationshipsRepository(db, BOB);
    expect(await bob.listEntities()).toEqual([]);
    expect(await bob.forSecurity(ids.RLA!)).toEqual([]);
    const [aliceEntity] = await relationshipsRepository(db, ALICE).listEntities("commodity");
    await expect(bob.add({ kind: "exposed_to", from: { securityId: ids.RLA! }, to: { entityId: aliceEntity!.id }, category: "speculation" })).rejects.toThrow("not found");
    const seen = await asUser(client, BOB, (tx) => tx.query("select id from relationships"));
    expect(seen.rows).toEqual([]);
  });

  it("removes a link entered by mistake, audited with what it said", async () => {
    const repo = relationshipsRepository(db, ALICE);
    const [competitor] = (await repo.forSecurity(ids.RLC!)).filter((r) => r.kind === "competitor_of");
    await repo.remove(competitor!.id);
    expect(await repo.forSecurity(ids.RLC!)).toEqual([]);
    const audit = await client.query<{ before: { kind: string } }>("select before from audit_log where entity_type = 'relationships' and action = 'delete'");
    expect(audit.rows[0]!.before.kind).toBe("competitor_of");
  });

  it("lists current commodity and macro exposures for stress scenarios, own links only", async () => {
    const repo = relationshipsRepository(db, ALICE);
    const gold = await repo.ensureEntity({ kind: "commodity", name: "Gold" });
    const rates = await repo.ensureEntity({ kind: "macro_series", name: "RBA cash rate" });
    const theme = await repo.ensureEntity({ kind: "theme", name: "Electrification" });
    await repo.add({ kind: "exposed_to", from: { securityId: ids.RLC! }, to: { entityId: gold.id }, category: "analytical_inference" });
    await repo.add({ kind: "exposed_to", from: { securityId: ids.RLC! }, to: { entityId: theme.id }, category: "analytical_inference" });
    const ended = await repo.add({ kind: "exposed_to", from: { securityId: ids.RLB! }, to: { entityId: rates.id }, category: "analytical_inference" });
    await repo.end(ended.id, "2026-06-30");
    const found = await repo.exposuresOf([ids.RLB!, ids.RLC!]);
    expect(found).toEqual([{ securityId: ids.RLC, kind: "commodity", name: "Gold" }]);
    expect(await relationshipsRepository(db, BOB).exposuresOf([ids.RLC!])).toEqual([]);
  });
});
