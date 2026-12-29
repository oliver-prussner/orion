import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { SEC_LINES_CHANGED_AT } from "@/core/marketdata";
import { statementsDue } from "./sync-statements";

const at = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("statementsDue", () => {
  it("fetches a company with nothing stored", () => {
    expect(statementsDue({ lastRetrievedAt: null, latestAnnualPeriodEnd: null }, at("2026-12-18"))).toBe(true);
  });

  it("waits for the next annual report, then looks every 14 days until it arrives", () => {
    // Year to 31 Dec 2025 stored: the FY2026 10-K is looked for from 1 Mar 2027 (31 Dec 2026 + 60 days).
    const stored = { lastRetrievedAt: at("2026-03-10"), latestAnnualPeriodEnd: plainDate("2025-12-31") };
    expect(statementsDue(stored, at("2026-08-01"))).toBe(false);
    expect(statementsDue(stored, at("2027-02-28"))).toBe(true); // 180-day backstop since 10 March
    const recent = { lastRetrievedAt: at("2027-02-20"), latestAnnualPeriodEnd: plainDate("2025-12-31") };
    expect(statementsDue(recent, at("2027-02-28"))).toBe(false);
    expect(statementsDue(recent, at("2027-03-01"))).toBe(false); // looked 9 days ago
    expect(statementsDue(recent, at("2027-03-06"))).toBe(true);
  });

  it("looks for each quarterly report once a company is known to file them", () => {
    // Quarter to 30 Sep 2027 stored; the next period ends 31 Dec, looked for from 25 days after (30 Dec + 25 days).
    const stored = { lastRetrievedAt: at("2027-11-10"), latestAnnualPeriodEnd: plainDate("2026-12-31"), latestQuarterEnd: plainDate("2027-09-30") };
    expect(statementsDue(stored, at("2028-01-23"))).toBe(false);
    expect(statementsDue(stored, at("2028-01-24"))).toBe(true);
    expect(statementsDue({ ...stored, lastRetrievedAt: at("2028-01-20") }, at("2028-01-24"))).toBe(false);
    // The year is newer than the last quarter: the first quarter of the new year is next.
    const year = { lastRetrievedAt: at("2028-02-20"), latestAnnualPeriodEnd: plainDate("2027-12-31"), latestQuarterEnd: plainDate("2027-09-30") };
    expect(statementsDue(year, at("2028-04-24"))).toBe(false);
    expect(statementsDue(year, at("2028-04-25"))).toBe(true);
    // A foreign company files no quarters, so it is not asked for them.
    expect(statementsDue({ ...year, latestQuarterEnd: null }, at("2028-04-25"))).toBe(false);
  });

  it("re-reads after 180 days for restatements, and every 14 days when no annual period is known", () => {
    expect(statementsDue({ lastRetrievedAt: at("2026-06-01"), latestAnnualPeriodEnd: plainDate("2026-05-31") }, at("2026-11-28"))).toBe(true);
    expect(statementsDue({ lastRetrievedAt: at("2026-12-10"), latestAnnualPeriodEnd: null }, at("2026-12-18"))).toBe(false);
    expect(statementsDue({ lastRetrievedAt: at("2026-12-01"), latestAnnualPeriodEnd: null }, at("2026-12-18"))).toBe(true);
  });

  it("reads a company again once after Orion learns to read more lines", () => {
    const changed = SEC_LINES_CHANGED_AT.getTime();
    const hour = 60 * 60 * 1000;
    const target = (ms: number) => ({ lastRetrievedAt: new Date(ms), latestAnnualPeriodEnd: plainDate("2026-09-30") });
    expect(statementsDue(target(changed - hour), new Date(changed + hour))).toBe(true);
    expect(statementsDue(target(changed + hour), new Date(changed + 2 * hour))).toBe(false);
  });
});
