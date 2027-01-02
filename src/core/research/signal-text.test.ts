import { describe, expect, it } from "vitest";
import { firstDateIs, readableSignal } from "./signal-text";

describe("readableSignal", () => {
  it("says where a found company ranked without template keys", () => {
    expect(
      readableSignal(
        "Ranked 4 of 2454 US companies on Orion's discovery pre-screen: 100.0/100 (confidence A, 6 of 6 factors measured) from CY2025 SEC figures. Operating margin 48.2%; Debt to equity 0.00x. Strongest: balance_sheet; weakest: cash. No price or valuation is checked yet.",
      ),
    ).toBe("Ranked 4 of 2,454 US companies on its 2025 accounts, scoring 100 out of 100. Operating margin 48.2%; Little or no debt. Strongest on balance sheet, weakest on cash generation. No price or valuation is checked yet.");
  });

  it("says so when some figures were missing", () => {
    expect(readableSignal("Ranked 9 of 80 US companies on Orion's discovery pre-screen: 91.3/100 (confidence B, 5 of 6 factors measured) from CY2024 SEC figures.")).toBe("Ranked 9 of 80 US companies on its 2024 accounts, scoring 91.3 out of 100 with 5 of 6 figures known.");
  });

  it.each([
    ['Said a financial report will be late ("NT 10-Q: late filing notice: the 10-Q will be late")', "Said a financial report will be late (form NT 10-Q)"],
    ["2 directors bought shares (US$ 100,000 in total)", "2 directors bought shares (US$100,000 in total)"],
    ["sales fell 18.7% on a year earlier, after -13.6% in Q2", "sales fell 18.7% on a year earlier, after \u221213.6% in Q2"],
    [
      "NT 10-Q: late filing notice: the 10-Q will be late (2026-12-04, released after the close on a Friday). Check the reason.",
      "Its quarterly report will be late (NT 10-Q). Announced 2026-12-04, after the close on a Friday. Check the reason.",
    ],
    [
      'The 10-Q filed 2026-12-09 newly says "material weakness", and uses 54.13 cautious words per 10,000, against 39.97 a year earlier.',
      'The quarterly report (10-Q) filed 2026-12-09 newly says "material weakness", and uses 54 cautious words in every 10,000, against 40 a year earlier.',
    ],
    ["Free cash flow / net income 128.6%; Revenue growth, latest year 115.1%; Debt to equity 0.31x.", "Free cash flow 128.6% of profit; Sales grew 115.1% in the latest year; Debt 0.31 times equity."],
    ["Revenue growth, latest year -4.2%", "Sales fell 4.2% in the latest year"],
    ['Announced a class action ("Example Limited: Class Action")', 'Announced a class action ("Example Limited: Class Action")'],
  ])("puts %s in the screens' words", (stored, shown) => expect(readableSignal(stored)).toBe(shown));
});

describe("firstDateIs", () => {
  it.each([
    [{ kind: "discovery_prescreen", summary: "Ranked 4 of 2454 US companies on Orion's discovery pre-screen." }, "figures_end"],
    [{ kind: "discovery_prescreen", summary: "Discovery pre-screen 70.0/100 (confidence B)." }, "published"],
    [{ kind: "quarter_turned_down", summary: "In Q3 sales fell 4%." }, "figures_end"],
    [{ kind: "insider_buying", summary: "3 directors bought." }, "published"],
  ] as const)("tells a day figures run to from a day something was published: %o", (signal, expected) => expect(firstDateIs(signal)).toBe(expected));
});
