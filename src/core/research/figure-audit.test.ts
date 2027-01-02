import { describe, expect, it } from "vitest";
import type { StoredFinancialStatement } from "@/core/db/repositories/financial-statements";
import { plainDate, toDecimal } from "@/core/finance";
import { normalisePeriod } from "@/core/finance";
import { auditFigures } from "./figure-audit";

// Made-up statements. Values in thousands (unit 1000).
const statement = (over: Partial<StoredFinancialStatement> & { lines: [string, string][] }): StoredFinancialStatement => ({
  id: "r1",
  securityId: "s1",
  provider: "sec-edgar",
  licence: "public",
  retrievedAt: new Date("2026-12-01T00:00:00Z"),
  knownAt: new Date("2026-12-01T00:00:00Z"),
  type: "income",
  fiscalPeriod: "FY2026",
  periodStart: plainDate("2025-07-01"),
  periodEnd: plainDate("2026-06-30"),
  periodLength: "annual",
  accountingStandard: "ifrs",
  currency: "AUD",
  unit: toDecimal(1000),
  lineItems: over.lines.map(([code, value]) => ({ label: code, code, value: toDecimal(value) })),
  ...over,
} as StoredFinancialStatement);

const fy26 = statement({ lines: [["revenue", "412345"], ["net_income", "-12050"]] });
const claim = (ref: string, period: string | null, line: string, value: string, unit = "millions", currency = "AUD") => ({
  ref,
  period,
  figure: { line, value, unit, currency } as never,
});

describe("auditFigures", () => {
  it("allows for the stated rounding, flags differences, other currencies and gaps", () => {
    const audit = auditFigures(
      [
        claim("C1", "FY2026", "revenue", "412.3"), // 412.345m: within 412.25 to 412.35
        claim("C2", "FY2026", "revenue", "412.4"), // outside
        claim("C3", "fy 2026", "net_income", "-12.1"), // -12.05m: within -12.15 to -12.05
        claim("C4", "FY2026", "revenue", "412.3", "millions", "USD"),
        claim("C5", "FY2025", "revenue", "300"),
        claim("C6", "FY2026", "cash", "50"),
        { ref: "C7", period: "FY2026", figure: null },
      ],
      [fy26],
    );
    expect(audit.items.map((i) => [i.ref, i.status, i.stored])).toEqual([
      ["C1", "matches", "AUD 412.35 millions"],
      ["C2", "differs", "AUD 412.35 millions"],
      ["C3", "matches", "AUD -12.05 millions"],
      ["C4", "other_currency", "AUD 412.35 millions"],
      ["C5", "missing_period", null],
      ["C6", "missing_line", null],
    ]);
    expect(audit.counts).toEqual({ matches: 2, differs: 1, other_currency: 1, missing_period: 1, missing_line: 1 });
    expect(audit.items[0]!.storedFrom).toBe("sec-edgar, FY2026 (period ending 2026-06-30)");
    expect(audit.noStatements).toBe(false);
  });

  it("matches a bare financial year to the annual statement ending that year when labels differ", () => {
    const labelled = statement({ fiscalPeriod: "2026", lines: [["revenue", "412345"]] });
    expect(auditFigures([claim("C1", "FY2026", "revenue", "412")], [labelled]).items[0]!.status).toBe("matches");
  });

  it("says when no statements are stored", () => {
    const audit = auditFigures([claim("C1", "FY2026", "revenue", "1")], []);
    expect(audit.noStatements).toBe(true);
    expect(audit.counts.missing_period).toBe(1);
  });

  it("normalises period labels", () => {
    expect(normalisePeriod("1H FY2026")).toBe("H1FY2026");
    expect(normalisePeriod("fy 2026")).toBe("FY2026");
    expect(["FY27", "2027", "FY2027", "H1 FY27"].map(normalisePeriod)).toEqual(["FY2027", "FY2027", "FY2027", "H1FY2027"]);
  });
});
