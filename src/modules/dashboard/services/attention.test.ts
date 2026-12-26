import { describe, expect, it } from "vitest";
import type { AccountRow } from "@/core/db/repositories/portfolio";
import type { SecurityRow } from "@/core/db/repositories/securities";
import { money, plainDate, replayLedger, toDecimal as d, type LedgerEvent } from "@/core/finance";
import type { AccountSnapshot, PortfolioSnapshot } from "@/core/portfolio";
import { rankRules } from "@/core/portfolio";
import { brokenThesisItems, missingEntryItems, policyItems } from "./attention";

// Made-up account and security.
const events: LedgerEvent[] = [{ id: "t1", type: "buy", date: plainDate("2026-01-05"), securityId: "s1", quantity: d(200), amount: money("2000", "AUD"), fees: money("10", "AUD") }];

function snapshot(ledgerFails = false): PortfolioSnapshot {
  const account = {
    account: { name: "Main", baseCurrency: "AUD" } as AccountRow,
    transactionCount: 1,
    events: ledgerFails ? [] : events,
    ledger: ledgerFails ? null : replayLedger("AUD", events),
    valuation: null,
    summary: null,
    weights: [],
    problem: null,
  } satisfies AccountSnapshot;
  return { asOf: plainDate("2026-12-18"), accounts: [account], securities: new Map([["s1", { ticker: "XYZ" } as SecurityRow]]), closes: new Map(), fxRates: [] };
}

describe("missingEntryItems", () => {
  const dividend = { securityId: "s1", type: "dividend" as const, exDate: plainDate("2026-08-20"), payDate: plainDate("2026-09-15"), amount: d("0.125"), currency: "AUD" as const };

  it("puts an account's missing dividends on one line that links to Income, and names each split", () => {
    const later = { ...dividend, exDate: plainDate("2026-11-02"), payDate: plainDate("2026-11-20") };
    expect(missingEntryItems(snapshot(), [dividend, later, { securityId: "s1", type: "split", exDate: plainDate("2026-10-01") }])).toEqual([
      { kind: "missing-entry", text: "Main: no split recorded for XYZ (ex-date 2026-10-01). You held 200 units.", href: "/portfolio" },
      { kind: "missing-entry", text: "Main: 2 dividends paid on shares you held are not recorded (XYZ 2). Check and record them on Income.", href: "/portfolio/income#missing-dividends" },
    ]);
    expect(missingEntryItems(snapshot(), [dividend])[0]!.text).toBe("Main: 1 dividend paid on shares you held is not recorded (XYZ 1). Check and record it on Income.");
  });

  it("leaves out accounts whose ledger fails", () => {
    expect(missingEntryItems(snapshot(true), [dividend])).toEqual([]);
  });
});

describe("brokenThesisItems", () => {
  it("lists each broken thesis by code with its broken pillars", () => {
    expect(
      brokenThesisItems([
        { securityId: "s2", ticker: "ZZZ", pillars: ["Margins expand"] },
        { securityId: "s1", ticker: "AAA", pillars: ["Debt falls", "Volumes grow"] },
      ]),
    ).toEqual([
      { kind: "thesis-broken", text: "AAA: thesis pillar broken (Debt falls; Volumes grow). Check the kill criteria and decide whether the thesis still holds.", href: "/research/security/s1" },
      { kind: "thesis-broken", text: "ZZZ: thesis pillar broken (Margins expand). Check the kill criteria and decide whether the thesis still holds.", href: "/research/security/s2" },
    ]);
  });

  it("lists each policy limit the portfolio is over, and nothing when the check could not run", () => {
    const rules = rankRules([
      { rule: "max_position", status: "breaks", limitPercent: d(20), actualPercent: d(30), offenders: ["ZZA"] },
      { rule: "max_sector", status: "holds", limitPercent: d(35), actualPercent: d(34), offenders: [] },
    ]);
    const checked = { status: "checked" as const, policy: {} as never, suggested: true, rules, unpriced: [], skipped: [] };
    expect(policyItems(checked)).toEqual([
      { kind: "policy", text: "Largest position: over the 20% limit at 30% (ZZA) (Orion's suggested policy).", href: "/portfolio/policy" },
    ]);
    expect(policyItems({ ...checked, suggested: false })[0]!.text).toBe("Largest position: over the 20% limit at 30% (ZZA).");
    expect(policyItems({ status: "no-accounts" })).toEqual([]);
  });
});
