import { z } from "zod";
import type { ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import type { FinancialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { addDays, dateInTimeZone, type PlainDate } from "@/core/finance";
import { ProviderError, SEC_COMPANY_FACTS_KEY_PREFIX, SEC_PROVIDER_ID, type ProviderResult, type SecFiling } from "@/core/marketdata";
import { changedALot, compareWording, filingWords, yearEarlier, type WordingChange } from "@/core/research/filing-wording";
import { reportTone, toneShift, type ToneShift } from "@/core/research/report-tone";
import type { JobHandler } from "../runner";
import { SEC_EXCHANGES } from "./sync-statements";

export const COMPARE_FILING_WORDING_JOB = "compare-filing-wording";
/** Event source of the comparisons: SEC's filings, compared by Orion. */
export const WORDING_SOURCE = "sec-wording";
/** Reports filed within this many days are compared. */
export const WORDING_LOOKBACK_DAYS = 30;
/** Comparisons per run: two documents of up to several megabytes each. */
export const WORDING_COMPARISONS_PER_RUN = 6;

export const WordingDetails = z.object({
  form: z.enum(["10-K", "10-Q"]),
  changedALot: z.boolean(),
  /** Decimal text; null when the reports were too short to compare. */
  cosine: z.string(),
  jaccard: z.string(),
  comparedWithFiledOn: z.iso.date(),
  /** Present when cautious words rose clearly or a severe phrase newly appeared (report-tone). */
  tone: z
    .object({
      before: z.number(),
      after: z.number(),
      rose: z.boolean(),
      rising: z.array(z.object({ term: z.string(), before: z.number(), after: z.number() })).max(5),
      newSevere: z.array(z.string()).max(5),
    })
    .optional(),
});

/** The comparison as an event. An ordinary one is stored too, for the record, so the documents are read once. */
export function wordingEvent(securityId: string, now: SecFiling, before: SecFiling, change: WordingChange | null, tone: ToneShift | null = null): ProviderEvent {
  const form = now.form as "10-K" | "10-Q";
  const big = change !== null && changedALot(form, change);
  const shared = change ? `${(change.jaccard * 100).toFixed(0)}% of words in both` : "";
  const toneNote = !tone
    ? ""
    : tone.newSevere.length > 0
      ? `; new this year: "${tone.newSevere.join('", "')}"`
      : `; cautious words up from ${tone.before} to ${tone.after} per 10,000`;
  return {
    externalId: now.accessionNumber,
    kind: "filing",
    category: "periodic_report",
    occurredOn: now.filingDate,
    publishedAt: null,
    title: change ? `${form} wording ${big ? "changed a lot" : "changed little or as usual"} from a year earlier (${shared})${toneNote}` : `${form} wording not compared: the main document is too short`,
    materiality: tone && tone.newSevere.length > 0 ? "material" : big || tone ? "notable" : "info",
    url: now.url,
    details: {
      form,
      ...(change ? { changedALot: big, cosine: change.cosine.toFixed(4), jaccard: change.jaccard.toFixed(4), words: change.words, wordsBefore: change.wordsBefore } : {}),
      comparedWith: before.url,
      comparedWithFiledOn: before.filingDate,
      ...(tone ? { tone } : {}),
    },
    securityIds: [securityId],
  };
}

type Outcome = { status: "compared"; form: string; changedALot: boolean; toneShift: boolean } | { status: "failed"; reason: string };

/**
 * Daily job (D-056): each new annual or quarterly report of the US companies in
 * use is compared, word count against word count, with the same report a year
 * earlier. The same two documents also give the report's tone: how often it uses
 * cautious words, and whether "going concern" or "material weakness" newly
 * appears (report-tone). One event per report; scan-signals turns a big change
 * or a darker tone into a warning.
 */
export function compareFilingWordingHandler(deps: {
  fetchFilings: (cik: string) => Promise<ProviderResult<SecFiling[]>>;
  fetchDocument: (url: string) => Promise<string>;
  statements: Pick<FinancialStatementsRepository, "syncTargets">;
  events: Pick<SharedEventsRepository, "record" | "known">;
  comparisonsPerRun?: number;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const since: PlainDate = addDays(dateInTimeZone(deps.now?.() ?? new Date(), "UTC"), -WORDING_LOOKBACK_DAYS);
    const targets = (await deps.statements.syncTargets(SEC_PROVIDER_ID, SEC_EXCHANGES, { rawRequestKeyPrefix: SEC_COMPANY_FACTS_KEY_PREFIX })).filter((t) => t.symbol);
    const budget = deps.comparisonsPerRun ?? WORDING_COMPARISONS_PER_RUN;
    const results: Record<string, Outcome> = {};
    let used = 0;
    for (const t of targets) {
      if (used >= budget) break;
      let filings: readonly SecFiling[];
      try {
        filings = (await deps.fetchFilings(t.symbol!)).data;
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        results[t.ticker] = { status: "failed", reason: error.kind };
        if (error.kind === "rate_limited") break;
        continue;
      }
      const recent = filings.filter((f) => (f.form === "10-K" || f.form === "10-Q") && f.filingDate >= since);
      const known = await deps.events.known(WORDING_SOURCE, recent.map((f) => f.accessionNumber));
      for (const filing of recent) {
        const before = yearEarlier(filing, filings);
        if (known.has(filing.accessionNumber) || !before || used >= budget) continue;
        used += 1;
        results[`${t.ticker} ${filing.form}`] = await ctx.step(filing.accessionNumber, async (): Promise<Outcome> => {
          try {
            const now = filingWords(await deps.fetchDocument(filing.url));
            const earlier = filingWords(await deps.fetchDocument(before.url));
            const change = compareWording(now, earlier);
            const event = wordingEvent(t.securityId, filing, before, change, change ? toneShift(reportTone(earlier), reportTone(now)) : null);
            await deps.events.record(WORDING_SOURCE, [event]);
            return { status: "compared", form: filing.form, changedALot: event.details.changedALot === true, toneShift: "tone" in event.details };
          } catch (error) {
            if (!(error instanceof ProviderError)) throw error;
            return { status: "failed", reason: error.kind };
          }
        });
      }
    }
    return { securities: targets.length, compared: used, results };
  };
}
