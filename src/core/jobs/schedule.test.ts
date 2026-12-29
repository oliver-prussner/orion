import { describe, expect, it } from "vitest";
import { dailyJobRequest, hourInTimeZone, isDue } from "./schedule";

describe("daily job schedule", () => {
  it("reads the local hour in the job's time zone", () => {
    // 22:00 UTC on 19 December is 09:00 on 20 December in Sydney (AEDT, UTC+11).
    expect(hourInTimeZone(new Date("2026-12-19T22:00:00Z"), "Australia/Sydney")).toBe(9);
    expect(hourInTimeZone(new Date("2026-12-19T12:30:00Z"), "Australia/Sydney")).toBe(23);
    expect(hourInTimeZone(new Date("2026-12-19T13:05:00Z"), "Australia/Sydney")).toBe(0);
  });

  it("queues a job with an earliest hour only from that local hour on", () => {
    const job = { type: "sync-prices", timeZone: "Australia/Sydney", earliestHour: 9 };
    expect(isDue(job, new Date("2026-12-19T13:05:00Z"))).toBe(false); // 00:05 Sydney, 20 Dec
    expect(isDue(job, new Date("2026-12-19T21:59:00Z"))).toBe(false); // 08:59 Sydney
    expect(isDue(job, new Date("2026-12-19T22:00:00Z"))).toBe(true); // 09:00 Sydney
    expect(isDue(job, new Date("2026-12-20T11:00:00Z"))).toBe(true); // 22:00 Sydney
  });

  it("queues a job without an earliest hour at any time, keyed by its local day", () => {
    const job = { type: "sync-events", timeZone: "Australia/Sydney" };
    const now = new Date("2026-12-19T13:05:00Z");
    expect(isDue(job, now)).toBe(true);
    expect(dailyJobRequest(job, now).idempotencyKey).toBe("sync-events:2026-12-20");
  });

  it("keys a one-off job by what it is for, so it is queued once", () => {
    const job = { type: "sync-statements", timeZone: "Australia/Sydney", onceFor: "2026-12-29T22:15:00.000Z" };
    const keys = ["2026-12-20T00:05:00Z", "2026-12-25T00:05:00Z"].map((now) => dailyJobRequest(job, new Date(now)).idempotencyKey);
    expect(keys).toEqual(["sync-statements:once:2026-12-29T22:15:00.000Z", "sync-statements:once:2026-12-29T22:15:00.000Z"]);
  });

  it("keys an hourly job by its local day and hour", () => {
    const job = { type: "sync-asx-announcements", timeZone: "Australia/Sydney", earliestHour: 9, hourly: true };
    // 2026-12-20 00:05 UTC is 11:05 Sydney (AEDT).
    expect(dailyJobRequest(job, new Date("2026-12-20T00:05:00Z")).idempotencyKey).toBe("sync-asx-announcements:2026-12-20T11");
    expect(dailyJobRequest(job, new Date("2026-12-20T00:55:00Z")).idempotencyKey).toBe("sync-asx-announcements:2026-12-20T11");
    expect(dailyJobRequest(job, new Date("2026-12-20T01:05:00Z")).idempotencyKey).toBe("sync-asx-announcements:2026-12-20T12");
  });
});
