import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { automationSchedulerRepository, automationsRepository, type NewAlert } from "@/core/db/repositories/automations";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { asUser, createTestDatabase, createUser } from "./test-database";

// Made-up securities and figures only.
const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let sec: string;

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
  await client.query(`insert into exchanges (code, mic, name, country, currency, time_zone) values ('TST', 'XTST', 'Test', 'AU', 'AUD', 'Australia/Sydney')`);
  const r = await client.query<{ id: string }>(
    `insert into securities (exchange_id, ticker, name, type, currency) select id, 'AUT', 'Auto Test Ltd', 'stock', 'AUD' from exchanges where code = 'TST' returning id`,
  );
  sec = r.rows[0]!.id;
});

const thresholdInput = () => ({
  name: "AUT above $10",
  kind: "price_threshold" as const,
  securityId: sec,
  config: { direction: "above", level: "10" },
  schedule: "daily" as const,
  minMateriality: "notable" as const,
});

const alert = (key: string): NewAlert => ({
  securityId: sec,
  materiality: "notable",
  title: "AUT closed above AUD 10",
  reason: "Closed at AUD 10.5 on 2026-12-15, above your level of AUD 10 (5.00% above).",
  figures: { close: "10.5", level: "10" },
  evidence: [{ date: "2026-12-15", close: "10.5", currency: "AUD", provider: "test" }],
  dedupeKey: key,
});

describe("automations repository", () => {
  it("creates, updates, disables and deletes automations, auditing each change", async () => {
    const repo = automationsRepository(db, ALICE);
    const a = await repo.create(thresholdInput());
    expect(a).toMatchObject({ enabled: true, schedule: "daily", kind: "price_threshold" });
    const updated = await repo.update(a.id, { ...thresholdInput(), name: "AUT weekly", schedule: "weekly", weekday: 1 });
    expect(updated).toMatchObject({ name: "AUT weekly", weekday: 1, enabled: true });
    expect((await repo.setEnabled(a.id, false))?.enabled).toBe(false);
    expect(await repo.delete(a.id)).toBe(true);
    expect(await repo.get(a.id)).toBeNull();
    const audit = await client.query<{ action: string }>(`select action from audit_log where entity_type = 'automations' and entity_id = $1 order by occurred_at, created_at`, [a.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(["create", "update", "update", "delete"]);
  });

  it("rejects bad schedules, two targets and another user's watchlist", async () => {
    const repo = automationsRepository(db, ALICE);
    await expect(repo.create({ ...thresholdInput(), schedule: "weekly" })).rejects.toThrow();
    await expect(repo.create({ ...thresholdInput(), weekday: 3 })).rejects.toThrow();
    const bobList = await watchlistsRepository(db, BOB).createWatchlist({ name: "Bob's" });
    await expect(repo.create({ ...thresholdInput(), securityId: null, kind: "price_move", watchlistId: bobList.id })).rejects.toThrow();
    await expect(repo.create({ ...thresholdInput(), watchlistId: bobList.id })).rejects.toThrow();
  });

  it("runs once per scheduled day, stores alerts with the run and skips duplicate alerts", async () => {
    const repo = automationsRepository(db, ALICE);
    const a = await repo.create(thresholdInput());
    const run = await repo.startRun({ automationId: a.id, trigger: "schedule", runDate: "2026-12-16" });
    expect(run).not.toBeNull();
    expect(await repo.startRun({ automationId: a.id, trigger: "schedule", runDate: "2026-12-16" })).toBeNull();

    const { run: done, alerts } = await repo.finishRun(run!.id, {
      status: "succeeded",
      results: { [sec]: { status: "fired" } },
      summary: "1 alert",
      alerts: [alert(`${a.id}:${sec}:2026-12-16`)],
    });
    expect(done).toMatchObject({ status: "succeeded", alertsRaised: 1, costUsd: "0" });
    expect(alerts).toHaveLength(1);
    await expect(repo.finishRun(run!.id, { status: "succeeded" })).rejects.toThrow(/already finished/);

    // A manual run on the same day is allowed, but the same alert is not raised twice.
    const manual = await repo.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-16" });
    const second = await repo.finishRun(manual!.id, { status: "succeeded", alerts: [alert(`${a.id}:${sec}:2026-12-16`)] });
    expect(second.run.alertsRaised).toBe(0);
    expect((await repo.previousFinishedRun(a.id, manual!.id))?.id).toBe(run!.id);
    expect((await repo.listRuns(a.id)).map((r) => r.trigger)).toEqual(["manual", "schedule"]);
    expect((await repo.latestRuns()).get(a.id)?.id).toBe(manual!.id);

    const audit = await client.query<{ actor: string; context: string; after: { alertIds: string[] } }>(
      `select actor, context, after from audit_log where action = 'automation_run' and entity_id = $1`,
      [run!.id],
    );
    expect(audit.rows[0]).toMatchObject({ actor: "automation", context: "AUT above $10" });
    expect(audit.rows[0]!.after.alertIds).toEqual([alerts[0]!.id]);
  });

  it("lists alerts, counts unread, marks read and dismisses", async () => {
    const repo = automationsRepository(db, ALICE);
    const a = await repo.create({ ...thresholdInput(), name: "inbox test" });
    const run = await repo.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-16" });
    const { alerts } = await repo.finishRun(run!.id, { status: "succeeded", alerts: [alert("inbox-1"), alert("inbox-2")] });
    const before = await repo.unreadAlertCount();
    expect(await repo.markRead([alerts[0]!.id])).toBe(1);
    expect(await repo.markRead([alerts[0]!.id])).toBe(0);
    expect(await repo.unreadAlertCount()).toBe(before - 1);
    // Undo puts it back once, without the rating it got on the way (D-205).
    expect(await repo.rateAlert(alerts[0]!.id, "not_useful")).toBe(true);
    expect((await repo.getAlert(alerts[0]!.id))?.rating).toBe("not_useful");
    expect(await repo.markUnread(alerts[0]!.id)).toBe(true);
    expect(await repo.getAlert(alerts[0]!.id)).toMatchObject({ readAt: null, rating: null, ratedAt: null });
    expect(await repo.markUnread(alerts[0]!.id)).toBe(false);
    expect(await repo.unreadAlertCount()).toBe(before);
    expect(await repo.dismiss(alerts[1]!.id)).toBe(true);
    expect(await repo.dismiss(alerts[1]!.id)).toBe(false);
    expect(await repo.markUnread(alerts[1]!.id)).toBe(false);
    const visible = (await repo.listAlerts()).map((x) => x.id);
    expect(visible).toContain(alerts[0]!.id);
    expect(visible).not.toContain(alerts[1]!.id);
    expect((await repo.getAlert(alerts[1]!.id))?.readAt).not.toBeNull();
    // Alerts outlive the automation that raised them.
    await repo.delete(a.id);
    expect((await repo.getAlert(alerts[0]!.id))?.automationId).toBeNull();
  });

  it("keeps users apart in code and in row-level security", async () => {
    const alice = automationsRepository(db, ALICE);
    const bob = automationsRepository(db, BOB);
    const a = await alice.create({ ...thresholdInput(), name: "private" });
    const run = await alice.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-16" });
    const { alerts } = await alice.finishRun(run!.id, { status: "succeeded", alerts: [alert("private-1")] });
    expect(await bob.get(a.id)).toBeNull();
    expect(await bob.getAlert(alerts[0]!.id)).toBeNull();
    expect(await bob.markRead([alerts[0]!.id])).toBe(0);
    expect(await bob.dismiss(alerts[0]!.id)).toBe(false);
    await alice.markRead([alerts[0]!.id]);
    expect(await bob.markUnread(alerts[0]!.id)).toBe(false);
    expect(await bob.delete(a.id)).toBe(false);
    await expect(bob.startRun({ automationId: a.id, trigger: "manual", runDate: "2026-12-16" })).rejects.toThrow(/not found/);
    const seen = await asUser(client, BOB, async (tx) => (await tx.query(`select id from alerts union all select id from automations`)).rows);
    expect(seen).toEqual([]);
    expect((await automationSchedulerRepository(db).enabledAutomations()).some((x) => x.id === a.id)).toBe(true);
  });
});
