import { describe, expect, it } from "vitest";
import { healthSummary, jobHealth, type JobOutcomeTimes, type JobRunRecord } from "./health";

// 2026-12-20 10:00 Sydney (AEDT, UTC+11).
const NOW = new Date("2026-12-19T23:00:00Z");

function run(type: string, status: JobRunRecord["status"], createdAt: string, lastError: string | null = null): JobRunRecord {
  return { type, status, attempts: status === "failed" ? 3 : 1, lastError, finishedAt: status === "queued" ? null : new Date(createdAt), createdAt: new Date(createdAt) };
}

function outcome(type: string, lastSuccessAt: string | null, lastFailureAt: string | null = null): JobOutcomeTimes {
  return { type, lastSuccessAt: lastSuccessAt ? new Date(lastSuccessAt) : null, lastFailureAt: lastFailureAt ? new Date(lastFailureAt) : null };
}

const FRESH = [
  { name: "Exchange rates (RBA)", latestDate: "2026-12-18" },
  { name: "Prices (EODHD)", latestDate: "2026-12-19" },
];

describe("jobHealth", () => {
  it("flags nothing when every scheduled job succeeded today and the data is current", () => {
    const h = jobHealth({
      scheduled: ["sync-fx", "sync-prices"],
      runs: [run("sync-fx", "succeeded", "2026-12-19T22:00:00Z"), run("sync-prices", "succeeded", "2026-12-19T22:05:00Z")],
      outcomes: [outcome("sync-fx", "2026-12-19T22:00:00Z"), outcome("sync-prices", "2026-12-19T22:05:00Z")],
      sources: FRESH,
      now: NOW,
    });
    expect(h.problems).toEqual([]);
    expect(h.jobs.map((j) => [j.type, j.state, j.failuresInARow])).toEqual([
      ["sync-fx", "ok", 0],
      ["sync-prices", "ok", 0],
    ]);
    expect(healthSummary(h.problems)).toBeNull();
  });

  it("flags a job that failed twice in a row, with its last error, and stale data", () => {
    const h = jobHealth({
      scheduled: ["sync-fx"],
      runs: [
        // A retry in progress does not count either way.
        run("sync-fx", "queued", "2026-12-19T23:00:00Z", "timeout"),
        run("sync-fx", "failed", "2026-12-18T22:00:00Z", "RBA returned 403\nstack"),
        run("sync-fx", "failed", "2026-12-17T22:00:00Z", "RBA returned 403"),
        run("sync-fx", "cancelled", "2026-12-17T10:00:00Z"),
        run("sync-fx", "succeeded", "2026-12-16T22:00:00Z"),
        run("sync-fx", "failed", "2026-12-15T22:00:00Z"),
      ],
      outcomes: [outcome("sync-fx", "2026-12-16T22:00:00Z", "2026-12-18T22:00:00Z")],
      sources: [{ name: "Exchange rates (RBA)", latestDate: "2026-12-12" }],
      now: NOW,
    });
    expect(h.jobs[0]).toMatchObject({ state: "failing", failuresInARow: 2, lastError: "RBA returned 403" });
    expect(h.problems.map((p) => p.kind)).toEqual(["job-failing", "source-stale"]);
    // 2026-12-17 09:00 Sydney to 2026-12-20 is three days.
    expect(h.problems[0]!.text).toBe("Scheduled job sync-fx has failed 2 runs in a row (last success 3 days ago). Last error: RBA returned 403");
    expect(h.problems[1]!.text).toBe("Exchange rates (RBA): the latest stored date is 2026-12-12, 8 days old.");
    expect(healthSummary(h.problems)).toBe(
      "1 scheduled job failing or overdue and 1 data source out of date: Scheduled job sync-fx has failed 2 runs in a row (last success 3 days ago). Last error: RBA returned 403",
    );
  });

  it("does not call data out of date after a run of public holidays", () => {
    // 09:00 on Wednesday 30 Dec 2026, Sydney: nothing to read on 25 and 28 Dec, and Tuesday's data comes this morning.
    const at = new Date("2026-12-29T22:00:00Z");
    const ok = run("sync-fx", "succeeded", "2026-12-28T22:00:00Z");
    const check = (latestDate: string) => jobHealth({ scheduled: ["sync-fx"], runs: [ok], outcomes: [outcome("sync-fx", "2026-12-28T22:00:00Z")], sources: [{ name: "Exchange rates (RBA)", latestDate }], now: at }).problems.map((p) => p.kind);
    expect(check("2026-12-24")).toEqual([]);
    expect(check("2026-12-22")).toEqual(["source-stale"]);
  });

  it("does not flag a single failure", () => {
    const h = jobHealth({
      scheduled: ["sync-fx"],
      runs: [run("sync-fx", "failed", "2026-12-19T22:00:00Z", "once"), run("sync-fx", "succeeded", "2026-12-18T22:00:00Z")],
      outcomes: [outcome("sync-fx", "2026-12-18T22:00:00Z", "2026-12-19T22:00:00Z")],
      sources: FRESH,
      now: NOW,
    });
    expect(h.jobs[0]).toMatchObject({ state: "ok", failuresInARow: 1, lastError: "once" });
    expect(h.problems).toEqual([]);
  });

  it("flags a job that has never succeeded, one with no success for over two days, and one that never ran", () => {
    const h = jobHealth({
      scheduled: ["a-never-ok", "b-overdue", "c-never-run"],
      runs: [run("a-never-ok", "failed", "2026-12-19T22:00:00Z", "no key"), run("a-never-ok", "failed", "2026-12-18T22:00:00Z", "no key")],
      outcomes: [outcome("a-never-ok", null, "2026-12-19T22:00:00Z"), outcome("b-overdue", "2026-12-16T22:00:00Z")],
      sources: FRESH,
      now: NOW,
    });
    expect(h.jobs.map((j) => [j.type, j.state])).toEqual([
      ["a-never-ok", "never-succeeded"],
      ["b-overdue", "overdue"],
      ["c-never-run", "never-run"],
    ]);
    expect(h.problems.map((p) => p.text)).toEqual([
      "Scheduled job a-never-ok has never succeeded. Last error: no key",
      "Scheduled job b-overdue has not succeeded for 3 days; it should run every day.",
      "Scheduled job c-never-run has never run, though other scheduled jobs have.",
    ]);
  });

  it("keeps reporting an unscheduled job only while it is failing", () => {
    const h = jobHealth({
      scheduled: [],
      runs: [
        run("old-ok", "succeeded", "2026-12-10T22:00:00Z"),
        run("old-bad", "failed", "2026-12-19T22:00:00Z"),
        run("old-bad", "failed", "2026-12-18T22:00:00Z"),
        run("old-bad", "succeeded", "2026-12-17T22:00:00Z"),
      ],
      outcomes: [outcome("old-ok", "2026-12-10T22:00:00Z"), outcome("old-bad", "2026-12-17T22:00:00Z", "2026-12-19T22:00:00Z")],
      sources: [],
      now: NOW,
    });
    expect(h.jobs.map((j) => [j.type, j.state])).toEqual([["old-bad", "failing"]]);
  });

  it("flags nothing in a fresh environment where no system job has run", () => {
    const h = jobHealth({ scheduled: ["sync-fx"], runs: [], outcomes: [], sources: [{ name: "Prices (EODHD)", latestDate: null }], now: NOW });
    expect(h.jobs.map((j) => j.state)).toEqual(["waiting"]);
    expect(h.problems).toEqual([]);
  });

  it("flags an empty store once the jobs are running", () => {
    const h = jobHealth({
      scheduled: ["sync-prices"],
      runs: [run("sync-prices", "succeeded", "2026-12-19T22:00:00Z")],
      outcomes: [outcome("sync-prices", "2026-12-19T22:00:00Z")],
      sources: [{ name: "Prices (EODHD)", latestDate: null }],
      now: NOW,
    });
    expect(h.problems).toEqual([{ kind: "source-empty", subject: "Prices (EODHD)", text: "Prices (EODHD): nothing stored yet, though the scheduled jobs are running." }]);
  });

  it("does not flag a store nothing needs yet", () => {
    const h = jobHealth({
      scheduled: ["sync-prices"],
      runs: [run("sync-prices", "succeeded", "2026-12-19T22:00:00Z")],
      outcomes: [outcome("sync-prices", "2026-12-19T22:00:00Z")],
      sources: [{ name: "Prices (EODHD)", latestDate: null, needed: false }],
      now: NOW,
    });
    expect(h.problems).toEqual([]);
  });

  it("flags a source that keeps failing inside a job that finishes, once per source (D-123)", () => {
    const failing = (part: string, failures: number, first: string, last: string, type = "sync-macro-releases") => ({ type, part, failures, firstFailureAt: new Date(first), lastFailureAt: new Date(last), reason: "unavailable" });
    const h = jobHealth({
      scheduled: ["sync-macro-releases"],
      runs: [run("sync-macro-releases", "succeeded", "2026-12-19T22:00:00Z")],
      outcomes: [outcome("sync-macro-releases", "2026-12-19T22:00:00Z")],
      sources: FRESH,
      failing: [
        failing("abs:cpi", 30, "2026-12-16T22:00:00Z", "2026-12-19T22:00:00Z"),
        failing("abs:gdp", 28, "2026-12-17T01:00:00Z", "2026-12-19T22:00:00Z"),
        // One bad evening, and a single failure, are not flagged.
        failing("cash-rate", 3, "2026-12-19T19:00:00Z", "2026-12-19T22:00:00Z"),
        failing("austender", 1, "2026-12-18T22:00:00Z", "2026-12-18T22:00:00Z", "sync-government-contracts"),
      ],
      now: NOW,
    });
    expect(h.problems.map((p) => p.text)).toEqual([
      "Australian inflation, jobs, growth and wage figures (ABS): no new data since 2026-12-17, 3 days ago, because it is not answering. Orion keeps trying, and older figures stay.",
    ]);
    expect(healthSummary(h.problems)).toMatch(/^1 data source out of date: /);
  });

  it("says at once that announcements stopped because the free credits ran out, counted from the last one read (D-127)", () => {
    const h = jobHealth({
      scheduled: [],
      runs: [run("sync-asx-announcements", "succeeded", "2026-12-19T22:00:00Z")],
      outcomes: [outcome("sync-asx-announcements", "2026-12-19T22:00:00Z")],
      sources: FRESH,
      failing: [{ type: "sync-asx-announcements", part: "whole-job", failures: 2, firstFailureAt: new Date("2026-12-19T21:00:00Z"), lastFailureAt: new Date("2026-12-19T22:00:00Z"), lastOkAt: new Date("2026-12-14T22:00:00Z"), reason: "out_of_credits" }],
      now: NOW,
    });
    expect(h.problems.map((p) => p.text)).toEqual([
      "ASX announcements (FinancialFilings): no new data since 2026-12-15, 5 days ago, because the month's free credits are used up. Of the company news since then, Orion has only what Claude found on the web, so no news here does not mean nothing happened. When it can read them again, Orion goes back to where it stopped, up to 45 days.",
    ]);
  });
});

describe("database storage", () => {
  const at = (databaseBytes: number) => jobHealth({ scheduled: [], runs: [], outcomes: [], sources: [], databaseBytes, now: NOW });

  it("says how full the free database is, and warns from 80%", () => {
    expect(at(193_400_000)).toMatchObject({ storage: "193 of 500 MB used", problems: [] });
    expect(at(399_999_999).problems).toEqual([]);
    const full = at(400_000_000).problems;
    expect(full.map((p) => p.kind)).toEqual(["storage-filling"]);
    expect(healthSummary(full)).toBe("Orion's free database is filling up: 400 of 500 MB used. Ask Claude to make room before it is full, because Orion can stop working then.");
  });
});
