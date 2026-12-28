import { expect, it } from "vitest";
import { plainDate, toDecimal as d } from "@/core/finance";
import type { PortfolioSnapshot } from "@/core/portfolio";
import { ownedHoldings } from "./owned";

// Made-up accounts and holdings.
const holding = (securityId: string, quantity: string, costBase: string, marketValue: string | null) => ({
  securityId,
  quantity: d(quantity),
  costBase: d(costBase),
  marketValue: marketValue === null ? null : d(marketValue),
  price: marketValue === null ? null : { close: d(1), currency: "AUD", date: plainDate("2026-12-28") },
});
const account = (baseCurrency: string, holdings: unknown[] | null) => ({ account: { baseCurrency }, valuation: holdings && { holdings } });
const snapshot = (accounts: unknown[]) =>
  ({ accounts, securities: new Map(["a", "b", "c"].map((id) => [id, { ticker: id.toUpperCase(), name: `${id} Ltd` }])) }) as unknown as PortfolioSnapshot;

it("adds a company held in two accounts together and shares out the priced value", () => {
  const [aud, ...rest] = ownedHoldings(snapshot([account("AUD", [holding("a", "10", "100", "150"), holding("c", "5", "50", null)]), account("AUD", [holding("a", "10", "100", "150"), holding("b", "1", "500", "700")]), account("AUD", null)]));
  expect(rest).toEqual([]);
  // A: 300 of 1,000; B: 700 of 1,000. Cost of the priced ones: 200 + 500 = 700, so the gain is 300.
  expect([aud!.value.toString(), aud!.gain.toString(), aud!.gainFraction!.toFixed(4), aud!.priceDate]).toEqual(["1000", "300", "0.4286", "2026-12-28"]);
  expect(aud!.holdings.map((h) => [h.ticker, h.units.toString(), h.value?.toString() ?? null, h.gainFraction?.toString() ?? null, h.share?.toString() ?? null])).toEqual([
    ["B", "1", "700", "0.4", "0.7"],
    ["A", "20", "300", "0.5", "0.3"],
    ["C", "5", null, null, null],
  ]);
});

it("is empty without holdings", () => {
  expect(ownedHoldings(snapshot([account("AUD", [])]))).toEqual([]);
});
