import { describe, expect, it } from "vitest";
import type { AccountRow } from "@/core/db/repositories/portfolio";
import type { SecurityRow } from "@/core/db/repositories/securities";
import { money, plainDate, replayLedger, toDecimal as d, type LedgerEvent } from "@/core/finance";
import type { AccountSnapshot, PortfolioSnapshot } from "@/core/portfolio";
import { rankRules } from "@/core/portfolio";
import { alertItems, attentionItems, brokenThesisItems, draftItems, foundItems, missingEntryItems, newPickItems, policyItems, readyItems } from "./attention";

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

describe("attentionItems", () => {
  const priced = (date: string, asOf: string, currency = "AUD"): PortfolioSnapshot => {
    const base = snapshot();
    const valuation = { holdings: [{ securityId: "s1", price: { date: plainDate(date) } }] } as unknown as AccountSnapshot["valuation"];
    return { ...base, asOf: plainDate(asOf), accounts: [{ ...base.accounts[0]!, valuation }], securities: new Map([["s1", { ticker: "XYZ", currency } as SecurityRow]]) };
  };

  it("says a price has stopped only when its market kept trading, so Christmas and Easter raise nothing", () => {
    expect(attentionItems(priced("2026-12-24", "2026-12-30"))).toEqual([]);
    expect(attentionItems(priced("2027-03-25", "2027-03-31"))).toEqual([]);
    expect(attentionItems(priced("2026-12-22", "2026-12-30")).map((i) => [i.kind, i.title])).toEqual([["stale-price", "XYZ's price has stopped updating"]]);
    // New York traded on 28 December, so the same gap is one close longer there.
    expect(attentionItems(priced("2026-12-23", "2026-12-30", "USD"))).toHaveLength(1);
    expect(attentionItems(priced("2026-12-23", "2026-12-30"))).toEqual([]);
  });
});

describe("missingEntryItems", () => {
  const dividend = { securityId: "s1", type: "dividend" as const, exDate: plainDate("2026-08-20"), payDate: plainDate("2026-09-15"), amount: d("0.125"), currency: "AUD" as const };

  it("puts an account's missing dividends on one line that links to Income, and names each split", () => {
    const later = { ...dividend, exDate: plainDate("2026-11-02"), payDate: plainDate("2026-11-20") };
    expect(missingEntryItems(snapshot(), [dividend, later, { securityId: "s1", type: "split", exDate: plainDate("2026-10-01") }])).toEqual([
      { kind: "missing-entry", tag: "Update", title: "Record the XYZ share split", detail: "Main held 200 units on 1 Oct, and the split is not recorded.", href: "/portfolio/trades" },
      { kind: "missing-entry", tag: "Update", title: "Record 2 dividends you were paid", detail: "XYZ 2 in Main. One button records them all.", href: "/portfolio/income#missing-dividends" },
    ]);
    expect(missingEntryItems(snapshot(), [dividend])[0]!.title).toBe("Record a dividend you were paid");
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
      { kind: "thesis-broken", tag: "Decide", title: "A reason for owning AAA has failed", detail: "Debt falls; Volumes grow. Decide whether the case still holds.", href: "/research/security/s1?show=notes#thesis" },
      { kind: "thesis-broken", tag: "Decide", title: "A reason for owning ZZZ has failed", detail: "Margins expand. Decide whether the case still holds.", href: "/research/security/s2?show=notes#thesis" },
    ]);
  });

  it("lists each policy limit the portfolio is over, and nothing when the check could not run", () => {
    const rules = rankRules([
      { rule: "max_position", status: "breaks", limitPercent: d(20), actualPercent: d(30), offenders: ["ZZA"] },
      { rule: "max_sector", status: "holds", limitPercent: d(35), actualPercent: d(34), offenders: [] },
    ]);
    const checked = { status: "checked" as const, policy: {} as never, suggested: true, rules, unpriced: [], skipped: [] };
    expect(policyItems(checked)).toEqual([
      { kind: "policy", tag: "Decide", title: "One holding is over your size limit", detail: "Largest position: over the 20% limit at 30% (ZZA) (Orion's suggested policy).", href: "/portfolio/policy" },
    ]);
    expect(policyItems({ ...checked, suggested: false })[0]!.detail).toBe("Largest position: over the 20% limit at 30% (ZZA).");
    expect(policyItems({ status: "no-accounts" })).toEqual([]);
  });
});

describe("alertItems", () => {
  const alert = (title: string) => ({ id: title, level: "review_today" as const, materiality: "notable" as const, title, reason: `${title} because.`, securityId: null, ticker: null, raisedAt: "2026-12-18T00:00:00Z", pushed: false });

  it("lists each alert to act on now and gathers the ones to read", () => {
    const items = alertItems({ actNow: [alert("A"), alert("B")], reviewToday: [alert("C"), alert("D"), alert("E"), alert("F")] });
    expect(items.map((i) => [i.tag, i.title])).toEqual([["Decide", "A"], ["Decide", "B"], ["Read", "4 alerts to read"]]);
    expect(items[2]!.detail).toBe("C; D; E; and more.");
    expect(alertItems({ actNow: [], reviewToday: [alert("C")] })).toMatchObject([{ tag: "Read", title: "C", detail: "C because." }]);
    expect(alertItems({ actNow: [], reviewToday: [] })).toEqual([]);
  });
});

describe("readyItems", () => {
  it("asks once for new companies and once for news to agree on", () => {
    expect(readyItems({ newCompanies: [], newsChecks: [] })).toEqual([]);
    const one = readyItems({ newCompanies: ["Made-up Ltd"], newsChecks: ["XYZ"] });
    expect(one.map((i) => [i.tag, i.title, i.href])).toEqual([
      ["Decide", "Made-up Ltd is a new company ready for you", "/research/discover#ready-cases"],
      ["Decide", "Does the news on XYZ change anything?", "/research#needs-re-research"],
    ]);
    const many = readyItems({ newCompanies: ["A Ltd", "B Ltd"], newsChecks: ["XYZ", "ABC"] });
    expect(many.map((i) => i.title)).toEqual(["2 new companies are ready for you", "Does the news on 2 companies change anything?"]);
    expect(many[0]!.detail).toContain("A Ltd, B Ltd.");
  });
});

describe("newPickItems", () => {
  it("points at a company for a week after it becomes a pick", () => {
    const pick = (since: string | null) => ({ securityId: "s1", name: "Made-up Ltd", score: d("67.4"), since });
    const [item] = newPickItems([pick("2026-12-28")], plainDate("2027-01-04"));
    expect(item).toMatchObject({ tag: "Decide", title: "Made-up Ltd is now one of Orion's picks" });
    expect(item!.detail).toContain("67 out of 100");
    expect(newPickItems([pick("2026-12-28")], plainDate("2027-01-05"))).toEqual([]);
    expect(newPickItems([pick(null)], plainDate("2027-01-05"))).toEqual([]);
  });
});

describe("foundItems", () => {
  const company = (name: string, extra: Partial<Parameters<typeof foundItems>[0][number]> = {}) => ({ name, stage: "spotted", foundByOrion: true, foundOn: "2026-12-30", ...extra });
  const today = plainDate("2027-01-02");

  it("points once at what Orion's search found, until one is chosen or two weeks pass", () => {
    const four = ["A Inc", "B Inc", "C Inc", "D Inc"].map((n) => company(n));
    expect(foundItems(four, today).map((i) => [i.tag, i.title, i.detail])).toEqual([["Decide", "Orion found 4 new companies", "A Inc, B Inc, C Inc and more. Pick which to research first."]]);
    expect(foundItems([company("A Inc")], today)[0]!.title).toBe("Orion found a new company: A Inc");
    expect(foundItems([...four, company("E Inc", { stage: "triaged" })], today)).toEqual([]);
    expect(foundItems(four, plainDate("2027-01-13"))).toHaveLength(1);
    expect(foundItems(four, plainDate("2027-01-14"))).toEqual([]);
  });

  it("leaves out ideas from elsewhere and dropped ones", () => {
    expect(foundItems([company("A Inc", { foundByOrion: false }), company("B Inc", { stage: "dropped" })], today)).toEqual([]);
  });
});

describe("draftItems", () => {
  it("asks for each kind of waiting draft once", () => {
    expect(draftItems({ trades: 0, theses: [], scores: 0, research: [] })).toEqual([]);
    expect(draftItems({ trades: 2, theses: [], scores: 0, research: [] })).toMatchObject([{ tag: "Update", title: "2 CommSec trades to add", href: "/portfolio/trades" }]);
    const one = draftItems({ trades: 0, theses: ["XYZ"], scores: 1, research: [{ ticker: "ABC", versionId: "v1" }] });
    expect(one.map((i) => i.title)).toEqual(["Your reasons for XYZ are drafted", "One proposed score to accept", "New research on ABC to read and publish"]);
    expect(one[2]!.href).toBe("/research/v1");
    const many = draftItems({ trades: 0, theses: ["XYZ", "ABC"], scores: 3, research: [{ ticker: "ABC", versionId: "v1" }, { ticker: "DEF", versionId: "v2" }] });
    expect(many.map((i) => i.title)).toEqual(["2 sets of reasons to own are drafted", "3 proposed scores to accept", "2 research reports to read and publish"]);
    expect(many[2]!.href).toBe("/research");
  });
});
