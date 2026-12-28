import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { scoreDraftsRepository, ScoreDraftError } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { computeScore, plainDate, QUALITY_STANDARD_V1 } from "@/core/finance";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;
let otherId: string;

const proposal = {
  kind: "quality" as const,
  templateId: "quality-standard",
  judgements: { pricing_power: { score: 7.5, reason: "Raised prices without losing volume (made-up)." } },
  metrics: { industry_growth: { value: " 0.04 ", source: "Made-up industry report", category: 5 } },
  notes: "From the published research (made-up).",
  source: "Claude via the Orion connector",
};

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const sec = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, t, 'Example Ltd (made-up)', 'stock', 'AUD' from exchanges, unnest(array['EGS', 'EGT']) as t where code = 'ASX' returning id`,
  );
  [securityId, otherId] = sec.rows.map((r) => r.id) as [string, string];
});

const runFor = (userId: string, security: string) => scoreRunsRepository(db, userId).record({ securityId: security, result: computeScore(QUALITY_STANDARD_V1, {}, plainDate("2026-12-24")), inputs: {}, trigger: "user" });

describe("score drafts", () => {
  it("stores a checked proposal, audited, and lists it as pending", async () => {
    const repo = scoreDraftsRepository(db, ALICE);
    const draft = await repo.create({ securityId, ...proposal });
    expect(draft).toMatchObject({ kind: "quality", templateId: "quality-standard", status: "pending", usedRunId: null, metrics: { industry_growth: { value: "0.04" } } });
    expect((await repo.pending(securityId)).map((d) => d.id)).toEqual([draft.id]);
    expect(await repo.pending(otherId)).toEqual([]);
    const audit = await client.query<{ action: string }>("select action from audit_log where entity_type = 'score_drafts' and entity_id = $1", [draft.id]);
    expect(audit.rows).toEqual([{ action: "create" }]);
  });

  it("refuses a proposal that does not fit its template and stores nothing", async () => {
    const repo = scoreDraftsRepository(db, ALICE);
    const before = (await repo.pending()).length;
    await expect(repo.create({ securityId, ...proposal, metrics: { roic_5y: { value: "0.2", source: "x", category: 2 } } })).rejects.toThrow(ScoreDraftError);
    expect((await repo.pending()).length).toBe(before);
  });

  it("links a draft to the run saved from it, only for the same company and kind, once", async () => {
    const repo = scoreDraftsRepository(db, ALICE);
    const draft = await repo.create({ securityId, ...proposal });
    expect(await repo.markUsed(draft.id, (await runFor(ALICE, otherId)).id)).toBe(false);
    const run = await runFor(ALICE, securityId);
    expect(await repo.markUsed(draft.id, run.id)).toBe(true);
    expect(await repo.markUsed(draft.id, run.id)).toBe(false);
    expect(await repo.get(draft.id)).toMatchObject({ status: "used", usedRunId: run.id });
    expect(await repo.discard(draft.id)).toBe(false);
  });

  it("replaces a proposal still waiting for the same company and kind, audited, and leaves the rest", async () => {
    const repo = scoreDraftsRepository(db, ALICE);
    const first = await repo.create({ securityId, ...proposal });
    const elsewhere = await repo.create({ securityId: otherId, ...proposal });
    const bobs = await scoreDraftsRepository(db, BOB).create({ securityId, ...proposal });
    const second = await repo.create({ securityId, ...proposal });
    expect((await repo.pending(securityId)).map((d) => d.id)).toEqual([second.id]);
    expect(await repo.get(first.id)).toMatchObject({ status: "discarded", usedRunId: null });
    expect(await repo.get(elsewhere.id)).toMatchObject({ status: "pending" });
    expect(await scoreDraftsRepository(db, BOB).get(bobs.id)).toMatchObject({ status: "pending" });
    const audit = await client.query<{ after: unknown }>("select after from audit_log where entity_type = 'score_drafts' and entity_id = $1 and action = 'update'", [first.id]);
    expect(audit.rows).toEqual([{ after: { status: "discarded", replacedByNewer: true } }]);
    for (const [user, d] of [[ALICE, elsewhere], [ALICE, second], [BOB, bobs]] as const) await scoreDraftsRepository(db, user).discard(d.id);
  });

  it("never reads or decides another user's drafts", async () => {
    const draft = await scoreDraftsRepository(db, ALICE).create({ securityId, ...proposal });
    const bob = scoreDraftsRepository(db, BOB);
    expect(await bob.get(draft.id)).toBeNull();
    expect(await bob.pending()).toEqual([]);
    expect(await bob.discard(draft.id)).toBe(false);
    expect(await bob.markUsed(draft.id, (await runFor(BOB, securityId)).id)).toBe(false);
    expect(await scoreDraftsRepository(db, ALICE).markUsed(draft.id, (await runFor(BOB, securityId)).id)).toBe(false);
    expect(await scoreDraftsRepository(db, ALICE).discard(draft.id)).toBe(true);
  });
});
