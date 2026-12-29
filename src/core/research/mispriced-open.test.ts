import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { epochDay } from "@/core/marketdata";
import { MISPRICED_PICKS, openMispriced, type OpenMispricedDeps } from "./mispriced-open";
import type { PriceSeries } from "./signal-backtest";
import type { Signal } from "./signals";
import type { UniverseFigure } from "./universe";

// Made-up companies: number n earns a little more, grows a little faster and has risen a little further than n - 1.
const ON = plainDate("2026-12-30");
const COUNT = 120;
const ids = Array.from({ length: COUNT }, (_, i) => i + 1);
const figure = (cik: number, metric: UniverseFigure["metric"], concept: string, period: string, value: number): UniverseFigure => ({
  cik: String(cik),
  metric,
  concept,
  period,
  periodEnd: plainDate(`${period.slice(2, 6)}-12-31`),
  value: toDecimal(value),
});
const figures = ids.flatMap((n) => [
  figure(n, "revenue", "Revenues", "CY2024", 100e6),
  figure(n, "revenue", "Revenues", "CY2025", 100e6 + n * 100_000),
  figure(n, "operating_income", "OperatingIncomeLoss", "CY2024", 5e6),
  figure(n, "operating_income", "OperatingIncomeLoss", "CY2025", 6e6 + n * 50_000),
  figure(n, "diluted_shares", "WeightedAverageNumberOfDilutedSharesOutstanding", "CY2024", 10e6),
  figure(n, "diluted_shares", "WeightedAverageNumberOfDilutedSharesOutstanding", "CY2025", 10e6 - n * 100),
  figure(n, "cash", "CashAndCashEquivalentsAtCarryingValue", "CY2025Q4I", 1e6),
]);
const series = (n: number): PriceSeries => ({ days: [epochDay("2025-12-01"), epochDay("2026-12-01")], prices: [100_000 - n * 100, 100_000], breaks: [] });

function setup(over: Partial<OpenMispricedDeps> = {}) {
  const signals: { securityId: string; signal: Signal; reference: string }[] = [];
  const row = (ticker: string) => ({ id: `id-${ticker}`, ticker }) as never;
  const deps: OpenMispricedDeps = {
    universe: {
      figures: async () => figures,
      companies: async () => ids.map((n) => ({ cik: String(n), name: `Example ${n}`, ticker: `EX${n}`, exchange: n === 118 ? "OTC" : "Nasdaq" })),
    },
    users: async () => ["alice"],
    ideasFor: () => ({
      pipeline: async () => [],
      recordSignal: async (securityId, signal, reference) => {
        signals.push({ securityId, signal, reference });
        return { recorded: true, openedIdea: true, wroteCard: true };
      },
    }),
    followed: async () => new Set(["id-EX120"]),
    securities: { ensure: async (s) => row(s.ticker), findActive: async (_exchange, tickers) => new Map(tickers.filter((t) => t === "EX120").map((t) => [t, row(t)])) },
    seriesOf: (ticker) => series(Number(ticker.slice(2))),
    floats: new Map(),
    industryOf: async (cik) => (cik === "119" ? "6022" : "3571"),
    ...over,
  };
  return { deps, signals };
}

describe("openMispriced", () => {
  it("opens the best fifteen it can, without banks, companies off the main exchanges or ones already followed", async () => {
    const { deps, signals } = setup();
    const result = await openMispriced(deps, ON);
    expect(result).toEqual({ year: 2025, listed: 119, noPrice: 0, priced: 119, wrongIndustry: 1, ranked: 118, recorded: MISPRICED_PICKS - 1, opened: MISPRICED_PICKS - 1 });
    // The followed company took first place, so the sixteenth is not pulled in: the test never bought it.
    expect(signals.map((s) => s.securityId)).toEqual(Array.from({ length: 14 }, (_, i) => `id-EX${117 - i}`));
    expect(signals[0]!.reference).toBe("mispriced:CY2025");
  });

  it("says why in figures, with the price's day", async () => {
    const { deps, signals } = setup();
    await openMispriced(deps, ON);
    const { summary } = signals[0]!.signal;
    // 117: 9,988,300 shares at US$10, less US$1m cash, is a business priced at US$98.883m earning US$11.85m on US$111.7m of sales.
    expect(summary).toContain("Ranked 2 of 118");
    expect(summary).toContain("Worth about US$100m at US$10.00 a share on 2026-12-01");
    expect(summary).toContain("operating profit 12.0% of the price of the whole business; sales 1.13 times that price; sales up 11.7%; operating margin up 5.6 points; share count down 0.1%; share price up 13.3% over a year");
    expect(summary.length).toBeLessThan(1000);
  });

  it("opens nothing when the prices did not load", async () => {
    const { deps, signals } = setup({ seriesOf: () => null });
    await expect(openMispriced(deps, ON)).rejects.toThrow("Only 0 companies could be ranked");
    expect(signals).toEqual([]);
  });
});
