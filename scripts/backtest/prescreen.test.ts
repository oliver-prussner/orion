/**
 * Backtest of the discovery pre-screen (D-048) on free SEC frames. Skipped in
 * normal test runs; the "Backtest" workflow runs it with RUN_BACKTEST=1 from
 * GitHub's servers (this repository's cloud sessions cannot reach data.sec.gov).
 * Prints aggregates only: the job log is public, so no company is ever named.
 */
import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { backtestReport, backtestYear, debtFreeEffect, type BacktestYear } from "@/core/research/prescreen-backtest";
import { fetchSecFrame, InMemoryRawResponseStore } from "@/core/marketdata";
import { framePeriod, INTEREST } from "@/core/research/universe";
import { figuresFor, userAgent } from "./sec-frames";

const BASE_YEARS = [2016, 2017, 2018, 2019, 2020, 2021];

describe.skipIf(!process.env.RUN_BACKTEST)("discovery pre-screen backtest (SEC frames)", () => {
  it("compares the pre-screen and inflection screen with the rest two years later", { timeout: 1_800_000 }, async () => {
    const years = [...new Set(BASE_YEARS.flatMap((y) => [y - 2, y - 1, y, y + 2]))].sort();
    const figures = await figuresFor(years);
    console.log(`${figures.length} figures read for CY${years[0]}-CY${years.at(-1)}`);
    const results: BacktestYear[] = BASE_YEARS.map((y) => backtestYear(figures, y, plainDate(`${y + 1}-12-31`)));
    for (const line of backtestReport(results)) console.log(line);
    // The debt-free rule of D-147: are the companies it lets into the best 30 or 100 as good as the ones it pushes out?
    for (const y of BASE_YEARS) {
      const period = framePeriod(INTEREST, y);
      const interest = [];
      for (const concept of INTEREST.concepts) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        // Some tags are newer than the year.
        const rows = await fetchSecFrame({ store: new InMemoryRawResponseStore(), userAgent }, concept, "USD", period).then(({ data }) => data.rows, () => []);
        for (const r of rows) interest.push({ cik: r.cik, metric: INTEREST.metric, concept, period, periodEnd: plainDate(r.end), value: r.value });
      }
      for (const picks of [30, 100]) {
        const effect = debtFreeEffect([...figures, ...interest], y, plainDate(`${y + 1}-12-31`), picks);
        for (const [group, c] of Object.entries(effect)) {
          const pct = (d: { times(n: number): { toFixed(n: number): string } } | null) => (d ? `${d.times(100).toFixed(1)}%` : "n/a");
          console.log(`debt-free rule CY${y} best ${picks}, ${group}: ${c.companies} companies; still reporting ${pct(c.stillReporting)}; growth ${pct(c.medianRevenueGrowth)}; margin ${pct(c.medianOperatingMargin)}; positive cash ${pct(c.positiveFreeCashFlow)}`);
        }
      }
    }
    expect(results.every((r) => r.prescreened > 0)).toBe(true);
  });
});
