import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS } from "@/core/ai/tools/orion-tools";
import type { ToolContext } from "@/core/ai/tools/types";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { signalOutlooksRepository } from "@/core/db/repositories/signal-outlooks";
import { signalReviewsRepository } from "@/core/db/repositories/signal-reviews";
import { plainDate } from "@/core/finance";
import { recordSignalOutlooks } from "@/core/research/signal-outlooks";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up security, prices and sources only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let estimateId: string;

const tool = (name: string) => ORION_TOOLS.find((t) => t.name === name)!;
const ctx = (userId: string, now: string) => ({ db, userId, now: new Date(now), origin: "https://orion.example" }) as unknown as ToolContext;
const LATER = "2026-09-20T02:00:00Z";
const waiting = async (userId = ALICE, now = LATER) => (await tool("list_signals_to_review").run(ctx(userId, now), { limit: 5 })) as { waiting: number; signals: { estimateId: string; months: number; turnedOut: string; result: string }[] };
const save = (input: object, userId = ALICE) => tool("save_signal_review").run(ctx(userId, LATER), { estimateId, months: 3, evidence: [], ...input } as never);
const source = { title: "Made-up notice", url: "https://example.com/notice", publishedOn: "2026-08-01" };
const explanation = "Made-up: the contract had been reported in the press a week earlier.";

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  const id = (await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'SRA', 'Made-up', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`)).rows[0]!.id;
  const prices = (securityId: string, from: string, days: number, value: string) =>
    client.query(`insert into prices_daily (security_id, date, close, currency, provider, licence, retrieved_at) select $1, $2::date + n, ${value}, 'AUD', 'a', 'personal', now() from generate_series(0, $3::int - 1) n`, [securityId, from, days]);
  await prices(id, "2026-03-01", 91, "10 + (n % 2) * 0.10");
  await ideasRepository(db, ALICE).recordSignal(id, { kind: "large_contract", direction: "opportunity", summary: "Made-up contract.", firstAvailableOn: plainDate("2026-06-01"), card: {} }, "test:1", plainDate("2026-06-01"));
  await recordSignalOutlooks(db, ALICE, plainDate("2026-06-02"));
  const [o] = await signalOutlooksRepository(db, ALICE).list();
  estimateId = o!.id;
  await prices(o!.benchmarkSecurityId!, "2026-06-03", 110, "100");
  await prices(id, "2026-06-03", 110, "9.9");
  await prices(id, "2026-09-21", 1, "9.9");
});

describe("signal reviews", () => {
  it("lists the three month result, not an unsurprising one month result", async () => {
    expect((await waiting(ALICE, "2026-07-20T02:00:00Z")).waiting).toBe(0);
    const list = await waiting();
    expect(list).toMatchObject({ waiting: 1, signals: [{ estimateId, months: 3, turnedOut: "wrong" }] });
  });

  it("refuses a cause without a source, a cause that contradicts the result, and a result not waiting", async () => {
    await expect(save({ cause: "already_priced", explanation })).rejects.toThrow(/at least one source/);
    await expect(save({ cause: "thesis_played_out", explanation, evidence: [source] })).rejects.toThrow(/turned out wrong/);
    await expect(save({ cause: "already_priced", explanation, evidence: [{ ...source, publishedOn: "2027-01-01" }] })).rejects.toThrow(/future/);
    await expect(save({ months: 12, cause: "no_clear_cause", explanation })).rejects.toThrow(/not waiting/);
  });

  it("keeps each user's reviews to themselves", async () => {
    expect((await waiting(BOB)).waiting).toBe(0);
    await expect(save({ cause: "already_priced", explanation, evidence: [source] }, BOB)).rejects.toThrow(/not waiting/);
    expect(await save({ cause: "already_priced", explanation, evidence: [source] })).toMatchObject({ saved: true });
    expect((await waiting()).waiting).toBe(0);
    const [mine] = await signalReviewsRepository(db, ALICE).standing();
    expect(mine).toMatchObject({ code: "SRA", cause: "already_priced", right: false, months: 3 });
    const bob = signalReviewsRepository(db, BOB);
    expect(await bob.standing()).toEqual([]);
    expect(await bob.reject(mine!.id)).toBe(false);
    await expect(bob.create({ outlookId: estimateId, months: 1, result: mine!.result, cause: "no_clear_cause", explanation, evidence: [], source: "x" })).rejects.toThrow();
    expect(await asUser(client, BOB, async (tx) => (await tx.query("select 1 from signal_reviews")).rows)).toEqual([]);
  });

  it("can only be rejected, which opens the result for another review", async () => {
    await expect(client.query("update signal_reviews set explanation = 'x'")).rejects.toThrow(/immutable/);
    const repo = signalReviewsRepository(db, ALICE);
    const [mine] = await repo.standing();
    expect(await repo.reject(mine!.id)).toBe(true);
    expect(await repo.reject(mine!.id)).toBe(false);
    expect(await repo.standing()).toEqual([]);
    expect((await waiting()).waiting).toBe(1);
    const audits = await client.query<{ action: string }>("select action from audit_log where entity_type = 'signal_reviews' order by created_at");
    expect(audits.rows.map((r) => r.action)).toEqual(["create", "update"]);
  });
});
