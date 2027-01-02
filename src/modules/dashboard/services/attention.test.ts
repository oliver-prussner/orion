import { describe, expect, it } from "vitest";
import type { AccountRow } from "@/core/db/repositories/portfolio";
import type { SecurityRow } from "@/core/db/repositories/securities";
import { money, plainDate, replayLedger, toDecimal as d, type LedgerEvent } from "@/core/finance";
import type { AccountSnapshot, PortfolioSnapshot } from "@/core/portfolio";
import { rankRules } from "@/core/portfolio";
import { alertItems, approvalItems, attentionItems, belowRequiredItems, brokenThesisItems, foundItems, missingEntryItems, newPickItems, policyItems, tradeItems, tradeReasonItems } from "./attention";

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
    const checked = { status: "checked" as const, policy: {} as never, suggested: true, rules, routes: [], currency: "AUD", belowRequired: [], unpriced: [], skipped: [] };
    expect(policyItems(checked)).toEqual([
      { kind: "policy", tag: "Decide", title: "One holding is over your size limit", detail: "Largest position: 30%, over the 20% limit (ZZA) (Orion's suggested policy).", href: "/portfolio/policy" },
    ]);
    expect(policyItems({ ...checked, suggested: false })[0]!.detail).toBe("Largest position: 30%, over the 20% limit (ZZA).");
    expect(policyItems({ status: "no-accounts" })).toEqual([]);
    const low = { securityId: "s1", label: "ZZA", expectedReturn: d("0.05"), required: d("0.1"), downside: null, sharePercent: d(30) };
    expect(belowRequiredItems({ ...checked, belowRequired: [low] }, plainDate("2027-01-03"))).toEqual([
      {
        kind: "below-required",
        tag: "Decide",
        title: "Is ZZA still worth keeping?",
        detail: "Your valuation expects it to return about 5% a year over 3 years, below the 10% Orion suggests asking for. It is 30% of what you own. Write down why you keep it, or what you will do.",
        href: "/research/security/s1?show=notes&decided=hold&on=2027-01-03#record-decision",
      },
    ]);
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

describe("approvalItems", () => {
  it("asks once for everything Claude prepared, whatever the kinds", () => {
    expect(approvalItems([])).toEqual([]);
    expect(approvalItems(["1 report", "3 scores"])).toMatchObject([{ tag: "Decide", title: "Accept what Claude prepared", detail: "1 report and 3 scores. One press for each.", href: "/research/waiting" }]);
    expect(approvalItems(["1 report", "3 scores", "2 valuations", "1 news note"])[0]!.detail).toBe("1 report, 3 scores, 2 valuations and more. One press for each.");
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

describe("tradeItems", () => {
  it("asks once for the trades read from Gmail", () => {
    expect(tradeItems(0)).toEqual([]);
    expect(tradeItems(1)[0]!.title).toBe("A CommSec trade to add");
    expect(tradeItems(2)).toMatchObject([{ tag: "Update", title: "2 CommSec trades to add", href: "/portfolio/trades" }]);
  });
});

describe("tradeReasonItems", () => {
  it("asks once for each company and side, while the trade is fresh", () => {
    const t = (ticker: string, action: "buy" | "sell", tradeDate: string) => ({ securityId: ticker, ticker, action, tradeDate });
    const items = tradeReasonItems([t("AAA", "buy", "2027-01-20"), t("AAA", "buy", "2027-01-05"), t("AAA", "sell", "2027-01-04"), t("BBB", "buy", "2026-12-01")], plainDate("2027-02-01"));
    expect(items.map((i) => [i.title, i.href])).toEqual([
      ["Why did you buy AAA?", "/research/security/AAA?show=notes&decided=buy&on=2027-01-20#record-decision"],
      ["Why did you sell AAA?", "/research/security/AAA?show=notes&decided=sell&on=2027-01-04#record-decision"],
    ]);
    expect(items[0]!.detail).toContain("You bought on 20 Jan and wrote no reason.");
  });
});
