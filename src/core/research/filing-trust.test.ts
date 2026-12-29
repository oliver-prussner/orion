import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import type { SecFiling } from "@/core/marketdata";
import { trustNotice, unreliableAccounts } from "./filing-trust";

const f = (form: string, filingDate: string, items: string[] = []): SecFiling => ({
  accessionNumber: `${form}-${filingDate}`,
  form,
  filingDate: plainDate(filingDate),
  reportDate: null,
  acceptedAt: null,
  items,
  description: null,
  url: "https://www.sec.gov/",
});
const day = plainDate("2026-12-30");

describe("filing trust (D-128)", () => {
  it("names late reports, withdrawn figures and auditor changes, and nothing else", () => {
    expect(trustNotice(f("NT 10-K", "2026-03-02"))).toBe("late_report");
    expect(trustNotice(f("NT 10-Q/A", "2026-03-02"))).toBe("late_report");
    expect(trustNotice(f("8-K", "2026-03-02", ["4.02", "9.01"]))).toBe("withdrawn_figures");
    expect(trustNotice(f("8-K/A", "2026-03-02", ["4.01"]))).toBe("auditor_change");
    expect(trustNotice(f("8-K", "2026-03-02", ["2.02"]))).toBeNull();
    // A late fund report says nothing about a company's accounts.
    expect(trustNotice(f("NT N-MFP", "2026-03-02"))).toBeNull();
    expect(trustNotice(f("10-K", "2026-03-02"))).toBeNull();
  });

  it("gives the newest late or withdrawn notice of the past year", () => {
    expect(unreliableAccounts([f("NT 10-K", "2026-03-02"), f("8-K", "2026-08-05", ["4.02"]), f("10-Q", "2026-11-05")], day)?.filingDate).toBe("2026-08-05");
    expect(unreliableAccounts([f("NT 10-K", "2025-12-30"), f("NT 10-Q", "2027-01-04")], day)).toBeNull();
    expect(unreliableAccounts([f("8-K", "2026-08-05", ["4.01"])], day)).toBeNull();
  });
});
