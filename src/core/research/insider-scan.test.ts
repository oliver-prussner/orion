import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { Form4Summary, InsiderRole } from "@/core/marketdata";
import { byStrength, insiderCluster } from "./insider-scan";

// Made-up purchases: [owner, filed on, shares, value, role].
type Row = [string, string, string, string, InsiderRole?];
const filings = (rows: Row[]) =>
  rows.map(([owner, on, shares, value, role = "director"], i) => {
    const nothing = { shares: toDecimal("0"), value: toDecimal("0") };
    const form4: Form4Summary = { owner, roles: [role], officerTitle: null, bought: { shares: toDecimal(shares), value: toDecimal(value) }, sold: nothing, otherTransactions: 0, underPlan: false };
    return { accessionNumber: String(i), filedOn: plainDate(on), form4 };
  });
const asOf = plainDate("2026-12-23");
const three: Row[] = [["A", "2026-12-23", "1000", "100000"], ["B", "2026-12-10", "1000", "90000"], ["C", "2026-12-01", "100", "10000", "officer"]];

describe("insiderCluster", () => {
  it("needs three different directors or officers and US$200,000 together", () => {
    const c = insiderCluster(filings(three), asOf)!;
    expect([c.buyers, c.total.toString()]).toEqual([3, "200000"]);
    expect(insiderCluster(filings([three[0]!, three[1]!, ["C", "2026-12-01", "100", "9999", "officer"]]), asOf)).toBeNull();
    expect(insiderCluster(filings([...three.slice(0, 2), ["A", "2026-12-02", "1000", "95000"]]), asOf)).toBeNull();
  });
  it("leaves out big outside holders and purchases older than 30 days", () => {
    expect(insiderCluster(filings([...three.slice(0, 2), ["Fund", "2026-12-20", "100000", "9000000", "ten_percent_owner"]]), asOf)).toBeNull();
    expect(insiderCluster(filings([...three.slice(0, 2), ["C", "2026-11-23", "100", "50000"]]), asOf)).toBeNull();
  });
  it("leaves out an offering, where everyone pays one price", () => {
    expect(insiderCluster(filings([["A", "2026-12-23", "10000", "100000"], ["B", "2026-12-23", "20000", "200000"], ["C", "2026-12-23", "5000", "50000"]]), asOf)).toBeNull();
  });
  it("ranks by the number of buyers, then the money", () => {
    const c = (buyers: number, total: string) => ({ buyers, total: toDecimal(total) });
    expect([c(3, "900000"), c(4, "300000"), c(3, "950000")].toSorted(byStrength).map((x) => x.total.toString())).toEqual(["300000", "950000", "900000"]);
  });
});
