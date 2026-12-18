import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { pushSubscriptionsRepository } from "@/core/db/repositories/push-subscriptions";
import { asUser, createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

const sub = (n: string) => ({ endpoint: `https://push.example.com/${n}`, p256dh: "key", auth: "auth", label: "Phone", minMateriality: "material" as const });

describe("push subscriptions repository", () => {
  it("saves a device once per browser, updates it on re-subscribe and audits without keys", async () => {
    const repo = pushSubscriptionsRepository(db, ALICE);
    const first = await repo.save(sub("a"));
    await repo.recordFailure(first.id);
    const again = await repo.save({ ...sub("a"), p256dh: "new", minMateriality: "notable" });
    expect(again.id).toBe(first.id);
    expect(again).toMatchObject({ p256dh: "new", minMateriality: "notable", failureCount: 0 });
    expect(await repo.list()).toHaveLength(1);
    const audit = await client.query<{ after: Record<string, unknown> }>(`select after from audit_log where entity_type = 'push_subscriptions' and entity_id = $1`, [first.id]);
    expect(audit.rows[0]!.after).toEqual({ id: first.id, label: "Phone", minMateriality: "material", endpointHost: "push.example.com" });
  });

  it("refuses bad endpoints and never takes over another user's device", async () => {
    await expect(pushSubscriptionsRepository(db, ALICE).save({ ...sub("x"), endpoint: "http://insecure.example.com/x" })).rejects.toThrow();
    await pushSubscriptionsRepository(db, ALICE).save(sub("shared"));
    await expect(pushSubscriptionsRepository(db, BOB).save(sub("shared"))).rejects.toThrow(/another user/);
  });

  it("records successes, removes expired devices and keeps users apart", async () => {
    const alice = pushSubscriptionsRepository(db, ALICE);
    const bob = pushSubscriptionsRepository(db, BOB);
    const d = await alice.save(sub("b"));
    await alice.recordSuccess(d.id, new Date("2026-12-16T00:00:00Z"));
    expect((await alice.list()).find((x) => x.id === d.id)?.lastSuccessAt?.toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(await bob.list()).toEqual([]);
    expect(await bob.remove(d.id)).toBe(false);
    await bob.removeExpired(d.id);
    expect((await alice.list()).some((x) => x.id === d.id)).toBe(true);
    const seen = await asUser(client, BOB, async (tx) => (await tx.query(`select id from push_subscriptions`)).rows);
    expect(seen).toEqual([]);
    await alice.removeExpired(d.id);
    expect((await alice.list()).some((x) => x.id === d.id)).toBe(false);
    expect(await alice.remove((await alice.list())[0]!.id)).toBe(true);
  });
});
