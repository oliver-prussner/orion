/**
 * SEC frames for the backtests, read from GitHub's servers (this repository's
 * cloud sessions cannot reach data.sec.gov). Shared by the backtest scripts.
 */
import { plainDate } from "@/core/finance";
import { fetchSecFrame, InMemoryRawResponseStore } from "@/core/marketdata";
import { framePeriod, UNIVERSE_CONCEPTS, type UniverseFigure } from "@/core/research/universe";

export const userAgent = process.env.SEC_USER_AGENT || "Orion backtest (private, non-commercial research tool)";

/** Most companies' sales before the 2018 accounting rule; the tag was then retired, so the live search has no use for it. */
const OLD_REVENUE = "SalesRevenueNet";
const OLD_REVENUE_LAST_YEAR = 2018;

/** `oldRevenue` also reads the retired sales tag, for companies whose year has no revenue otherwise. */
export async function figuresFor(years: readonly number[], { oldRevenue = false } = {}): Promise<UniverseFigure[]> {
  const store = new InMemoryRawResponseStore();
  const out: UniverseFigure[] = [];
  for (const year of years) {
    const from = out.length;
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
    if (oldRevenue && year <= OLD_REVENUE_LAST_YEAR) {
      const known = new Set(out.slice(from).filter((f) => f.metric === "revenue").map((f) => f.cik));
      const { data } = await fetchSecFrame({ store, userAgent }, OLD_REVENUE, "USD", `CY${year}`);
      // Stored under the current total-sales tag, so everything after reads it as sales.
      for (const r of data.rows) if (!known.has(r.cik)) out.push({ cik: r.cik, metric: "revenue", concept: "Revenues", period: `CY${year}`, periodEnd: plainDate(r.end), value: r.value });
    }
  }
  return out;
}
