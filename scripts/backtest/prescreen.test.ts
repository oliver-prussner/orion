/**
 * Backtest of the discovery pre-screen (D-048) on free SEC frames. Skipped in
 * normal test runs; the "Backtest" workflow runs it with RUN_BACKTEST=1 from
 * GitHub's servers (this repository's cloud sessions cannot reach data.sec.gov).
 * Prints aggregates only: the job log is public, so no company is ever named.
 */
import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { fetchSecFrame, InMemoryRawResponseStore } from "@/core/marketdata";
import { backtestReport, backtestYear, type BacktestYear } from "@/core/research/prescreen-backtest";
import { framePeriod, UNIVERSE_CONCEPTS, type UniverseFigure } from "@/core/research/universe";

const BASE_YEARS = [2016, 2017, 2018, 2019, 2020, 2021];
const userAgent = process.env.SEC_USER_AGENT || "Orion backtest (private, non-commercial research tool)";

async function figuresFor(years: readonly number[]): Promise<UniverseFigure[]> {
  const store = new InMemoryRawResponseStore();
  const out: UniverseFigure[] = [];
  for (const year of years) {
    for (const c of UNIVERSE_CONCEPTS) {
      for (const concept of c.concepts) {
        const period = framePeriod(c, year);
        try {
          const { data } = await fetchSecFrame({ store, userAgent }, concept, c.unit ?? "USD", period);
          for (const r of data.rows) out.push({ cik: r.cik, metric: c.metric, concept, period, periodEnd: plainDate(r.end), value: r.value });
        } catch (error) {
          console.log(`frame ${concept} ${period} not read: ${error instanceof Error ? error.message : String(error)}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 150)); // SEC limit: 10 requests a second.
      }
    }
  }
  return out;
}

describe.skipIf(!process.env.RUN_BACKTEST)("discovery pre-screen backtest (SEC frames)", () => {
  it("compares the pre-screen and inflection screen with the rest two years later", { timeout: 1_800_000 }, async () => {
    const years = [...new Set(BASE_YEARS.flatMap((y) => [y - 2, y - 1, y, y + 2]))].sort();
    const figures = await figuresFor(years);
    console.log(`${figures.length} figures read for CY${years[0]}-CY${years.at(-1)}`);
    const results: BacktestYear[] = BASE_YEARS.map((y) => backtestYear(figures, y, plainDate(`${y + 1}-12-31`)));
    for (const line of backtestReport(results)) console.log(line);
    expect(results.every((r) => r.prescreened > 0)).toBe(true);
  });
});
