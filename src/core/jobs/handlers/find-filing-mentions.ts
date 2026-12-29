import type { ProviderEvent, SharedEventsRepository } from "@/core/db/repositories/events";
import { addDays, dateInTimeZone, plainDate, type PlainDate } from "@/core/finance";
import { filerName, isOwnFiling, isReadableDocument, mentionIn, spokenName } from "@/core/research/filing-mentions";
import type { searchFilings } from "@/core/sources/filing-search";
import { ReportReadError } from "@/core/sources/polite-fetch";
import type { JobHandler } from "../runner";

export const FIND_FILING_MENTIONS_JOB = "find-filing-mentions";
export const MENTIONS_SOURCE = "sec-mentions";
/** Days of filings searched each run; each mention is stored once, so the overlap covers missed runs. */
export const MENTION_LOOKBACK_DAYS = 7;
/** Reports and announcements. Fund holdings, prospectuses for notes and share forms name everyone. */
export const MENTION_FORMS = ["8-K", "10-K", "10-Q", "6-K", "20-F", "40-F", "S-1", "F-1", "S-4", "F-4"] as const;
/** A company named by more filers than this in a week is named by everyone (a giant, a share registry), which says nothing. */
export const MOST_FILERS = 10;
/** Documents opened per run; the rest wait for the next day. */
export const MENTION_READS_PER_RUN = 30;
const PAUSE_MS = 500;

export interface MentionTarget {
  readonly id: string;
  readonly name: string;
  readonly ticker: string;
  readonly exchangeCode: string;
}

const US_EXCHANGES = new Set(["NYSE", "NASDAQ", "NYSEAMERICAN", "AMEX"]);

type Outcome = { status: "read"; filers: number; added: number; waiting?: number } | { status: "named_everywhere" } | { status: "no_name" } | { status: "failed"; reason: string };

/**
 * Daily job (D-136): other companies' US filings that name a company someone
 * holds or watches, with the words they used. For the record and for research,
 * never a signal: nobody has measured what a mention is worth.
 */
export function findFilingMentionsHandler(deps: {
  targets: () => Promise<readonly MentionTarget[]>;
  search: (q: Parameters<typeof searchFilings>[0]) => ReturnType<typeof searchFilings>;
  /** The lines of a filing that hold the words. */
  lines: (url: string, words: string) => Promise<readonly string[]>;
  events: Pick<SharedEventsRepository, "record" | "known">;
  wait?: (ms: number) => Promise<void>;
  now?: () => Date;
}): JobHandler {
  return async (ctx) => {
    const today = dateInTimeZone(deps.now?.() ?? new Date(), "UTC");
    const from: PlainDate = addDays(today, -MENTION_LOOKBACK_DAYS);
    const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const targets = await deps.targets();
    const counts = { companies: targets.length, added: 0, namedEverywhere: 0, waiting: 0, failed: 0 };
    let reads = 0;
    let failedInARow = 0;
    for (const t of targets) {
      // SEC's search is down or turning us away: the next run covers these days too.
      if (failedInARow >= 3) {
        counts.failed++;
        continue;
      }
      const outcome = await ctx.step(t.id, async (): Promise<Outcome> => {
        const spoken = spokenName(t.name);
        if (!spoken) return { status: "no_name" };
        try {
          await wait(PAUSE_MS);
          const { total, results } = await deps.search({ words: `"${spoken}"`, forms: MENTION_FORMS, from, to: today, limit: 100 });
          const byFiler = new Map<string, (typeof results)[number]>();
          for (const r of results) {
            if (!r.company || !isReadableDocument(r.form, r.type) || isOwnFiling(r.company, { ...t, us: US_EXCHANGES.has(t.exchangeCode) })) continue;
            if (!byFiler.has(r.company)) byFiler.set(r.company, r);
          }
          if (total > 100 || byFiler.size > MOST_FILERS) return { status: "named_everywhere" };
          const idOf = (r: (typeof results)[number]) => `${t.id}:${r.url.split("/").at(-2)}`;
          const known = await deps.events.known(MENTIONS_SOURCE, [...byFiler.values()].map(idOf));
          const found: ProviderEvent[] = [];
          let waiting = 0;
          for (const [filer, r] of byFiler) {
            if (known.has(idOf(r))) continue;
            if (reads >= MENTION_READS_PER_RUN) {
              waiting++;
              continue;
            }
            reads++;
            let quote: string | null = null;
            try {
              for (const line of await deps.lines(r.url, spoken)) if ((quote = mentionIn(line, spoken))) break;
            } catch (error) {
              if (!(error instanceof ReportReadError)) throw error;
              waiting++;
              continue;
            }
            if (!quote) continue;
            const who = filerName(filer.split(";")[0]!);
            found.push({
              externalId: idOf(r),
              kind: "public_record",
              category: "other",
              occurredOn: plainDate(r.filed),
              publishedAt: null,
              title: `${who} names ${spoken} in a US filing: "${quote}"`,
              materiality: "info",
              url: r.url,
              details: { record: "filing_mention", form: r.form, filer: who, quote },
              securityIds: [t.id],
            });
          }
          const added = await deps.events.record(MENTIONS_SOURCE, found);
          return { status: "read", filers: byFiler.size, added, ...(waiting > 0 ? { waiting } : {}) };
        } catch (error) {
          if (!(error instanceof ReportReadError)) throw error;
          return { status: "failed", reason: error.message };
        }
      });
      failedInARow = outcome.status === "failed" ? failedInARow + 1 : 0;
      if (outcome.status === "failed") counts.failed++;
      if (outcome.status === "named_everywhere") counts.namedEverywhere++;
      if (outcome.status === "read") {
        counts.added += outcome.added;
        counts.waiting += outcome.waiting ?? 0;
      }
    }
    return counts;
  };
}
