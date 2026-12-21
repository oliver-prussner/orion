/**
 * SEC frames for the backtests, read from GitHub's servers (this repository's
 * cloud sessions cannot reach data.sec.gov). Shared by the backtest scripts.
 */
import { plainDate } from "@/core/finance";
import { fetchSecFrame, InMemoryRawResponseStore } from "@/core/marketdata";
import { framePeriod, UNIVERSE_CONCEPTS, type UniverseFigure } from "@/core/research/universe";

export const userAgent = process.env.SEC_USER_AGENT || "Orion backtest (private, non-commercial research tool)";

export async function figuresFor(years: readonly number[]): Promise<UniverseFigure[]> {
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
