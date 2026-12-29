import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { jobsRepository, type JobsRepository } from "@/core/db/repositories/jobs";
import { PermanentJobError, createJobRunner, enqueueDailyJobs, type JobHandler } from "@/core/jobs";
import { asUser, createTestDatabase, createUser } from "./test-database";

const MINUTE = 60_000;
let client: PGlite;
let repo: JobsRepository;
let clock: Date;
const now = () => clock;
const advance = (ms: number) => (clock = new Date(clock.getTime() + ms));

beforeEach(async () => {
  const t = await createTestDatabase();
  client = t.client;
  repo = jobsRepository(t.db);
  // Jobs default to run_after = database now(), so the test clock starts just after it.
  clock = new Date(Date.now() + 1000);
});

const runner = (handlers: Record<string, JobHandler>, worker = "w1") => createJobRunner({ repo, handlers, worker, now });

describe("job queue", () => {
  it("runs a queued job and records its result and run history", async () => {
    const { job } = await repo.enqueue({ type: "echo", payload: { n: 2 } });
    const outcome = await runner({ echo: async ({ job }) => ({ doubled: (job.payload as { n: number }).n * 2 }) }).runOnce();
    expect(outcome).toMatchObject({ status: "succeeded", attempt: 1 });
    expect(await repo.get(job.id)).toMatchObject({ status: "succeeded", result: { doubled: 4 }, lockedBy: null });
    expect((await repo.runsFor(job.id)).map((r) => r.status)).toEqual(["succeeded"]);
  });

  it("is idle when nothing is due, and respects run_after", async () => {
    await repo.enqueue({ type: "echo", runAfter: new Date(clock.getTime() + MINUTE) });
    const r = runner({ echo: async () => null });
    expect((await r.runOnce()).status).toBe("idle");
    advance(MINUTE);
    expect((await r.runOnce()).status).toBe("succeeded");
  });

  it("gives a value from the newest successful result that has it", async () => {
    const run = async (type: string, result: unknown, fail = false) => {
      await repo.enqueue({ type, maxAttempts: 1 });
      await runner({ [type]: async () => { if (fail) throw new PermanentJobError("no"); return result; } }).runOnce();
      advance(MINUTE);
    };
    expect(await repo.latestResultText("sync", "readTo")).toBeNull();
    await run("sync", { readTo: "2026-12-17T01:00:00.000Z" });
    await run("sync", { readTo: "2026-12-17T02:00:00.000Z" });
    await run("sync", { status: "skipped" });
    await run("sync", null, true);
    await run("other", { readTo: "2026-12-18T00:00:00.000Z" });
    expect(await repo.latestResultText("sync", "readTo")).toBe("2026-12-17T02:00:00.000Z");
  });

  it("does not queue the same idempotency key twice", async () => {
    const first = await repo.enqueue({ type: "echo", idempotencyKey: "k1" });
    const second = await repo.enqueue({ type: "echo", idempotencyKey: "k1" });
    expect(first.created).toBe(true);
    expect(second).toMatchObject({ created: false, job: { id: first.job.id } });
  });

  it("retries with backoff, skipping completed steps, then succeeds", async () => {
    const calls: string[] = [];
    let failNext = true;
    const handler: JobHandler = async (ctx) => {
      const a = await ctx.step("fetch", async () => {
        calls.push("fetch");
        return 10;
      });
      const b = await ctx.step("compute", async () => {
        calls.push("compute");
        if (failNext) {
          failNext = false;
          throw new Error("provider timeout");
        }
        return a + 1;
      });
      return { b };
    };
    const { job } = await repo.enqueue({ type: "sync" });
    const r = runner({ sync: handler });
    expect(await r.runOnce()).toMatchObject({ status: "retrying", error: "Error: provider timeout" });
    expect(await repo.get(job.id)).toMatchObject({ status: "queued", lastError: "Error: provider timeout" });
    // First retry waits 1 minute.
    advance(MINUTE - 1);
    expect((await r.runOnce()).status).toBe("idle");
    advance(1);
    expect(await r.runOnce()).toMatchObject({ status: "succeeded", attempt: 2 });
    expect(calls).toEqual(["fetch", "compute", "compute"]);
    expect((await repo.get(job.id))?.result).toEqual({ b: 11 });
    expect((await repo.runsFor(job.id)).map((x) => x.status)).toEqual(["retrying", "succeeded"]);
  });

  it("fails after max attempts", async () => {
    const { job } = await repo.enqueue({ type: "boom", maxAttempts: 2 });
    const r = runner({ boom: async () => Promise.reject(new Error("always")) });
    await r.runOnce();
    advance(MINUTE);
    expect(await r.runOnce()).toMatchObject({ status: "failed", attempt: 2 });
    expect(await repo.get(job.id)).toMatchObject({ status: "failed", lastError: "Error: always" });
  });

  it("fails at once on a permanent error or an unknown job type", async () => {
    const { job: a } = await repo.enqueue({ type: "bad" });
    const { job: b } = await repo.enqueue({ type: "nobody-handles-this" });
    const r = runner({ bad: async () => Promise.reject(new PermanentJobError("payload missing symbol")) });
    await r.runOnce();
    await r.runOnce();
    expect((await repo.get(a.id))?.status).toBe("failed");
    expect((await repo.get(b.id))?.lastError).toMatch(/No handler registered/);
  });

  it("reclaims a job whose worker stopped responding", async () => {
    const { job } = await repo.enqueue({ type: "slow" });
    // Worker 1 claims the job and dies without finishing.
    await repo.claimNext("w1", clock, 15 * MINUTE);
    expect((await runner({ slow: async () => 1 }, "w2").runOnce()).status).toBe("idle");
    advance(15 * MINUTE + 1);
    expect(await runner({ slow: async () => 1 }, "w2").runOnce()).toMatchObject({ status: "succeeded", attempt: 2 });
    expect((await repo.get(job.id))?.status).toBe("succeeded");
  });

  it("runs until idle within a time budget", async () => {
    for (let i = 0; i < 3; i++) await repo.enqueue({ type: "echo" });
    const outcomes = await runner({ echo: async () => null }).runUntilIdle(60_000);
    expect(outcomes.map((o) => o.status)).toEqual(["succeeded", "succeeded", "succeeded"]);
  });

  it("enqueues daily jobs once per Sydney day", async () => {
    const schedule = [{ type: "market.nightly-sync", timeZone: "Australia/Sydney" }];
    // 2026-12-16T14:00Z is 17 Dec in Sydney.
    const first = await enqueueDailyJobs(repo, schedule, new Date("2026-12-16T14:00:00Z"));
    const again = await enqueueDailyJobs(repo, schedule, new Date("2026-12-16T15:00:00Z"));
    expect(first[0]?.created).toBe(true);
    expect(again[0]).toMatchObject({ created: false, jobId: first[0]?.jobId });
    expect((await repo.get(first[0]!.jobId))?.payload).toEqual({ day: "2026-12-17" });
  });

  it("lets a user see only the jobs they started", async () => {
    const alice = "00000000-0000-4000-8000-00000000000a";
    await createUser(client, alice, "alice@example.com");
    await repo.enqueue({ type: "research", userId: alice });
    await repo.enqueue({ type: "system" });
    const rows = await asUser(client, alice, (tx) => tx.query<{ type: string }>("select type from jobs"));
    expect(rows.rows.map((r) => r.type)).toEqual(["research"]);
  });
});
