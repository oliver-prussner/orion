import { researchRepository } from "@/core/db/repositories/research";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import {
  australianFinancialYear,
  combineValuationSummaries,
  currency,
  summariseFinancialYears,
  type CurrencyCode,
  type FinancialYearSummary,
  type PlainDate,
  type ValuationSummary,
} from "@/core/finance";
import { portfolioSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "@/core/portfolio";
import { attentionItems, type AttentionItem } from "./attention";
import { researchOverview, type ResearchOverview } from "./research-overview";
import { watchlistMoves, type WatchlistMove } from "./watchlist-moves";

export interface CurrencyTotals {
  currency: CurrencyCode;
  summary: ValuationSummary;
  /** This financial year's realised gains and income; null when there are none yet. */
  thisYear: FinancialYearSummary | null;
}

export interface DashboardData {
  asOf: PlainDate;
  financialYear: number;
  snapshot: PortfolioSnapshot;
  /** One entry per base currency across the accounts whose ledger works out (usually just AUD). */
  totals: CurrencyTotals[];
  attention: AttentionItem[];
  watchlistCount: number;
  moves: WatchlistMove[];
  research: ResearchOverview;
}

/** Everything the dashboard shows, read-only, for one user. */
export async function loadDashboard(db: PortfolioDatabase, userId: string, asOf: PlainDate): Promise<DashboardData> {
  const watchlists = watchlistsRepository(db, userId);
  const [snapshot, lists, reports] = await Promise.all([portfolioSnapshot(db, userId, asOf), watchlists.listWatchlists(), researchRepository(db, userId).listReports()]);
  const listItems = await Promise.all(lists.map(async (l) => ({ id: l.id, name: l.name, items: await watchlists.listItems(l.id) })));

  const financialYear = australianFinancialYear(asOf);
  const byCurrency = new Map<CurrencyCode, PortfolioSnapshot["accounts"]>();
  for (const a of snapshot.accounts) {
    if (!a.summary) continue;
    const c = currency(a.account.baseCurrency);
    byCurrency.set(c, [...(byCurrency.get(c) ?? []), a]);
  }
  const totals = [...byCurrency].map(([c, accounts]): CurrencyTotals => {
    const years = summariseFinancialYears(
      accounts.flatMap((a) => a.ledger!.realisedGains),
      accounts.flatMap((a) => a.ledger!.income),
    );
    return {
      currency: c,
      summary: combineValuationSummaries(
        c,
        accounts.map((a) => a.summary!),
      ),
      thisYear: years.find((y) => y.financialYear === financialYear) ?? null,
    };
  });

  const held = snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId));
  const research = researchOverview(reports, asOf, held);
  const attention = attentionItems(snapshot);
  if (research.dueForReview.length > 0) {
    const tickers = research.dueForReview.map((e) => e.ticker).join(", ");
    attention.push({ kind: "review-due", text: `Research due for review: ${tickers}.`, href: "/research" });
  }

  return {
    asOf,
    financialYear,
    snapshot,
    totals,
    attention,
    watchlistCount: lists.length,
    moves: watchlistMoves(listItems),
    research,
  };
}
