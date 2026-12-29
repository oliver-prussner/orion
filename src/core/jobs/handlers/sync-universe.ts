import { dateParts, plainDate, type PlainDate } from "@/core/finance";
import type { UniverseRepository } from "@/core/db/repositories/universe";
import { ProviderError, secFrameKey, type ProviderResult, type SecFrame, type SecListing } from "@/core/marketdata";
import { cheapListRequests } from "@/core/research/cheap-list";
import { latestCompleteYear, mainListings, universeSyncRequests } from "@/core/research/universe";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_UNIVERSE_JOB = "sync-universe";

/** True on the first Saturday of a month: the universe changes slowly, and each run stores the frames again. */
export function isFirstSaturday(day: PlainDate): boolean {
  const { year, month, day: d } = dateParts(day);
  return d <= 7 && new Date(Date.UTC(year, month - 1, d)).getUTCDay() === 6;
}

export interface UniverseSource {
  listings(): Promise<ProviderResult<SecListing[]>>;
  frame(concept: string, unit: "USD" | "shares", period: string): Promise<ProviderResult<SecFrame>>;
}

/**
 * Monthly job (issue #203): every US filer's key figures for the last two
 * complete calendar years from SEC's free frames API, plus SEC's list of
 * tickers and exchanges. Feeds the whole-market screen on the Discover page.
 * One failed frame is reported and the rest still run. Each download is its own
 * step, so a run cut off by the hosting time limit carries on where it stopped.
 *
 * The figures can arrive first from SEC's quarterly data sets (#241), which
 * carry no tickers. Without tickers no company counts as listed and discovery
 * finds nobody, so while no listing is stored the list is read on any day.
 * Likewise a frame never read yet, such as a tag Orion has only just learned
 * to read, is read on any day instead of up to a month later.
 */
export function syncUniverseHandler(deps: {
  source: () => UniverseSource;
  universe: Pick<UniverseRepository, "saveCompanies" | "ensureCompanies" | "saveFigures" | "hasListings" | "framesRead">;
  /** Run on any day (tests and hand-run checks); otherwise on the first Saturday of the month. */
  anyDay?: boolean;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-universe payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    const full = deps.anyDay || isFirstSaturday(day);
    const year = latestCompleteYear(day);
    const read = full ? new Set<string>() : await deps.universe.framesRead();
    // The company search's figures first; those only the reading list of cheap companies needs come last (D-157).
    const requests = [...universeSyncRequests(year), ...cheapListRequests(day)].filter((r) => !read.has(secFrameKey(r.concept, r.unit, r.period)));
    const needListings = full || !(await deps.universe.hasListings());
    if (!needListings && requests.length === 0) return { day, skipped: "Runs on the first Saturday of each month." };

    const source = deps.source();
    const now = deps.now?.() ?? new Date();
    const companies = needListings
      ? await ctx.step("listings", async () => {
          const listings = await source.listings();
          return deps.universe.saveCompanies(
            mainListings(listings.data.map((l) => ({ cik: l.cik, name: l.name, ticker: l.ticker, exchange: l.exchange }))),
            now,
          );
        })
      : null;

    const years = [year - 1, year];
    const frames: Record<string, { rows: number; written: number } | { failed: string }> = {};
    for (const request of requests) {
      const key = `${request.concept} ${request.period}`;
      try {
        frames[key] = await ctx.step(key, async () => {
          const { data } = await source.frame(request.concept, request.unit, request.period);
          await deps.universe.ensureCompanies(data.rows.map((r) => ({ cik: r.cik, name: r.entityName })), now);
          const written = await deps.universe.saveFigures(
            data.rows.map((r) => ({
              cik: r.cik,
              metric: request.metric,
              concept: request.concept,
              period: request.period,
              periodEnd: r.end,
              value: r.value.toString(),
              accession: r.accession,
            })),
            now,
          );
          return { rows: data.rows.length, written };
        });
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        frames[key] = { failed: error.message };
      }
    }
    const failed = Object.values(frames).filter((f) => "failed" in f).length;
    if (failed > 0 && failed === Object.keys(frames).length) throw new Error(`sync-universe: every frame failed (${failed}).`);
    return { day, years, ...(full ? {} : { early: "Only what had never been read; the rest follows on the first Saturday." }), companies, frames, failed };
  };
}
