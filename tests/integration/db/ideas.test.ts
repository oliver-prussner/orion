import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { plainDate } from "@/core/finance";
import { ideaCard } from "@/core/research/idea-card";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities and reasons.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
const ids: Record<string, string> = {};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  for (const code of ["IPA", "IPB"]) {
    const r = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [code]);
    ids[code] = r.rows[0]!.id;
  }
});

describe("ideas repository", () => {
  it("moves an idea through the stages with a reason at each step and audits each", async () => {
    const repo = ideasRepository(db, ALICE);
    await repo.addStep(ids.IPA!, { stage: "spotted", reason: "Made-up: new mine permit.", source: "Made-up newsletter", occurredOn: plainDate("2026-12-01") });
    await repo.addStep(ids.IPA!, { stage: "triaged", reason: "Made-up: cheap if the permit holds.", occurredOn: plainDate("2026-12-02") });
    await repo.addStep(ids.IPB!, { stage: "spotted", reason: "Made-up: peer of IPA.", source: "Discover screen", occurredOn: plainDate("2026-12-03") });
    await repo.addStep(ids.IPB!, { stage: "dropped", reason: "Made-up: too much debt.", occurredOn: plainDate("2026-12-03") });

    const pipeline = await repo.pipeline();
    expect(pipeline.map((s) => [s.ticker, s.stage])).toEqual([
      ["IPB", "dropped"],
      ["IPA", "triaged"],
    ]);
    expect((await repo.history(ids.IPA!)).map((s) => [s.stage, s.source])).toEqual([
      ["spotted", "Made-up newsletter"],
      ["triaged", null],
    ]);
    const audits = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'idea_steps'");
    expect(audits.rows[0]!.n).toBe(4);
  });

  it("refuses skipped stages, missing reasons or sources and dates before the last step", async () => {
    const repo = ideasRepository(db, ALICE);
    await expect(repo.addStep(ids.IPA!, { stage: "decided", reason: "x", occurredOn: plainDate("2026-12-05") })).rejects.toThrow(/can move to researched or dropped, not decided/);
    await expect(repo.addStep(ids.IPA!, { stage: "researched", reason: " ", occurredOn: plainDate("2026-12-05") })).rejects.toThrow(/reason/);
    await expect(repo.addStep(ids.IPA!, { stage: "researched", reason: "Done.", occurredOn: plainDate("2026-11-30") })).rejects.toThrow(/cannot be before/);
    await expect(ideasRepository(db, BOB).addStep(ids.IPA!, { stage: "spotted", reason: "Mine too.", occurredOn: plainDate("2026-12-05") })).rejects.toThrow(/where you spotted/);
  });

  it("keeps steps permanent and private", async () => {
    await expect(client.query("update idea_steps set reason = 'changed'")).rejects.toThrow(/permanent record/);
    await expect(client.query("delete from idea_steps")).rejects.toThrow(/permanent record/);
    const bobSees = await asUser(client, BOB, (tx) => tx.query<{ n: number }>("select count(*)::int as n from idea_steps"));
    expect(bobSees.rows[0]!.n).toBe(0);
  });

  it("versions opportunity cards, keeps them permanent and private, and audits each", async () => {
    const repo = ideasRepository(db, ALICE);
    const first = await repo.saveCard(ids.IPB!, {
      answers: ideaCard({ what_happened: { status: "answered", text: "Made-up contract.", category: "company_reported" } }),
      source: "ollie",
      firstAvailableOn: plainDate("2026-12-01"),
    });
    const second = await repo.saveCard(ids.IPB!, { answers: ideaCard(), source: "director_buying" });
    expect([first.versionNumber, second.versionNumber]).toEqual([1, 2]);
    expect(first.firstAvailableOn).toBe("2026-12-01");
    expect((await repo.latestCards([ids.IPB!])).get(ids.IPB!)?.versionNumber).toBe(2);
    expect((await repo.cardHistory(ids.IPB!)).map((c) => c.source)).toEqual(["director_buying", "ollie"]);
    expect(await ideasRepository(db, BOB).latestCards()).toEqual(new Map());
    await expect(client.query("update idea_cards set source = 'changed'")).rejects.toThrow(/permanent record/);
    const audit = await client.query<{ n: number }>("select count(*)::int as n from audit_log where entity_type = 'idea_cards'");
    expect(audit.rows[0]!.n).toBe(2);
    await expect(repo.saveCard(ids.IPB!, { answers: { ...ideaCard(), evidence: { status: "answered", text: "x" } } as never, source: "ollie" })).rejects.toThrow();
  });
});
