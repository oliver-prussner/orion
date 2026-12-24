import { addDays, plainDate, type PlainDate } from "@/core/finance";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { ProviderError } from "@/core/marketdata";
import { companyMatcher, type MatchableListing } from "@/core/research/company-match";
import { seriousRecallSignal, trialStoppedSignal, type Signal } from "@/core/research/signals";
import {
  CLINICAL_TRIALS_ATTRIBUTION,
  CLINICAL_TRIALS_PROVIDER_ID,
  trialChanges,
  trialUrl,
  type TrialQuery,
  type TrialRecord,
  type TrialsPage,
} from "@/core/sources/public-records/clinical-trials";
import { OPENFDA_ATTRIBUTION, OPENFDA_PROVIDER_ID, recallUrl, type RecallProduct, type RecallQuery, type RecallRecord, type RecallsPage } from "@/core/sources/public-records/openfda-recalls";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_PUBLIC_RECORDS_JOB = "sync-public-records";
/** Days of registry updates read each run; events are stored once, so the overlap only covers missed runs. */
export const TRIAL_LOOKBACK_DAYS = 7;
/** FDA enforcement reports come out weekly; two weeks covers a missed run. */
export const RECALL_LOOKBACK_DAYS = 14;
/** Most pages read per source and run (ClinicalTrials.gov pages hold up to 1,000 studies). */
const MAX_PAGES = 3;
const PAGE_SIZE = 1000;

/** Studies that report results move shares on the day the outcome is read, so they are events to read, not signals. */
const TRIAL_MATERIALITY = { stopped: "material", results_posted: "notable", completed: "notable", primary_completion_reached: "info" } as const;

export interface PublicRecordsDeps {
  fetchTrials: (q: TrialQuery) => Promise<TrialsPage>;
  fetchRecalls: (q: RecallQuery) => Promise<RecallsPage>;
  /** Keeps each page as received (raw provider data). */
  saveRaw: (provider: string, requestKey: string, url: string, body: string) => Promise<void>;
  /** Listings company names are matched against (whole names only, company-match.ts). */
  listings: () => Promise<MatchableListing[]>;
  record: (source: string, items: readonly ProviderEvent[]) => Promise<number>;
  users: () => Promise<string[]>;
  followed: (userId: string) => Promise<Set<string>>;
  ideasFor: (userId: string) => Pick<IdeasRepository, "recordSignal">;
}

interface Found {
  readonly source: string;
  readonly event: ProviderEvent;
  readonly signal: Signal | null;
}

function trialEvents(trials: readonly TrialRecord[], match: (name: string) => MatchableListing | null, from: PlainDate): { found: Found[]; unmatched: number } {
  const found: Found[] = [];
  let unmatched = 0;
  for (const t of trials) {
    const changes = trialChanges(null, t).filter((c) => c.kind !== "results_posted" || (t.resultsFirstPosted !== null && t.resultsFirstPosted >= from));
    if (changes.length === 0) continue;
    // The lead sponsor first; a listed collaborator only when the sponsor is not listed.
    const listing = match(t.sponsor) ?? t.collaborators.map(match).find((l) => l !== null) ?? null;
    if (!listing) {
      unmatched++;
      continue;
    }
    const postedOn = plainDate(t.lastUpdatePosted.length === 10 ? t.lastUpdatePosted : `${t.lastUpdatePosted}-01`.slice(0, 10));
    for (const c of changes) {
      found.push({
        source: CLINICAL_TRIALS_PROVIDER_ID,
        event: {
          // One event per study and change: a later run that sees the same state stores nothing.
          externalId: `${t.nctId}:${c.kind}`,
          kind: "public_record",
          category: "other",
          occurredOn: postedOn,
          publishedAt: null,
          title: `${listing.ticker}: ${c.summary} (${t.nctId})`,
          materiality: TRIAL_MATERIALITY[c.kind],
          url: trialUrl(t.nctId),
          details: {
            record: "clinical_trial",
            change: c.kind,
            leaning: c.leaning,
            nctId: t.nctId,
            title: t.title,
            status: t.status,
            whyStopped: t.whyStopped,
            phases: t.phases,
            sponsor: t.sponsor,
            matchedName: match(t.sponsor) ? t.sponsor : t.collaborators.find((n) => match(n)) ?? null,
            enrollment: t.enrollment,
            primaryCompletion: t.primaryCompletion,
            resultsFirstPosted: t.resultsFirstPosted,
            attribution: CLINICAL_TRIALS_ATTRIBUTION,
          },
          securityIds: [listing.id],
        },
        signal:
          c.kind === "stopped" ? trialStoppedSignal({ nctId: t.nctId, title: t.title, summary: c.summary, sponsor: t.sponsor, postedOn }) : null,
      });
    }
  }
  return { found, unmatched };
}

function recallEvents(recalls: readonly RecallRecord[], match: (name: string) => MatchableListing | null): { found: Found[]; unmatched: number } {
  const found: Found[] = [];
  let unmatched = 0;
  for (const r of recalls) {
    const matchedName = r.names.find((n) => match(n)) ?? null;
    const listing = matchedName ? match(matchedName) : null;
    if (!listing) {
      unmatched++;
      continue;
    }
    const reportedOn = plainDate(r.reportedOn);
    found.push({
      source: OPENFDA_PROVIDER_ID,
      event: {
        externalId: `${r.product}:${r.recallNumber}`,
        kind: "public_record",
        category: "other",
        occurredOn: reportedOn,
        publishedAt: null,
        title: `${listing.ticker}: FDA ${r.classification} ${r.product} recall ${r.recallNumber}`,
        materiality: r.classification === "Class I" ? "material" : "notable",
        url: recallUrl(r),
        details: {
          record: "fda_recall",
          product: r.product,
          recallNumber: r.recallNumber,
          classification: r.classification,
          status: r.status,
          firm: r.firm,
          matchedName,
          description: r.description.slice(0, 1000),
          reason: r.reason.slice(0, 1000),
          quantity: r.quantity,
          initiatedOn: r.initiatedOn,
          classifiedOn: r.classifiedOn,
          attribution: OPENFDA_ATTRIBUTION,
        },
        securityIds: [listing.id],
      },
      signal:
        r.classification === "Class I"
          ? seriousRecallSignal({ recallNumber: r.recallNumber, firm: r.firm, product: r.product, description: r.description, reason: r.reason, reportedOn })
          : null,
    });
  }
  return { found, unmatched };
}

/**
 * Daily early-signal job for two free government registers (D-054, split with the
 * government-contracts job): late-stage industry studies on ClinicalTrials.gov that
 * stopped early, finished or posted results, and FDA Class I drug and device recalls.
 * Records whose company matches a listing by whole name become shared events (read by
 * the event pass and the weekly briefing). Early stops and Class I recalls of a company a
 * user holds or watches are also recorded as warning signals, which start the outcome
 * estimate and its grading. A source that fails is reported and the other still runs.
 */
export function syncPublicRecordsHandler(deps: PublicRecordsDeps): JobHandler {
  return async (ctx) => {
    const payload = ctx.job.payload as { day?: unknown } | null;
    if (typeof payload?.day !== "string") throw new PermanentJobError("sync-public-records payload needs a day (YYYY-MM-DD)");
    const day = plainDate(payload.day);
    const matcher = companyMatcher(await deps.listings());
    const match = (name: string) => matcher.match(name);

    const trialsFrom = addDays(day, -TRIAL_LOOKBACK_DAYS);
    // Each step returns its own failures, so a retried run that reuses a saved step still reports them.
    const trialStep = await ctx.step(`trials-${day}`, async () => {
      const all: TrialRecord[] = [];
      const failures: string[] = [];
      let pageToken: string | undefined;
      try {
        for (let page = 0; page < MAX_PAGES; page++) {
          const p = await deps.fetchTrials({ updatedFrom: trialsFrom, pageSize: PAGE_SIZE, pageToken });
          await deps.saveRaw(CLINICAL_TRIALS_PROVIDER_ID, `studies/updated-from/${trialsFrom}/${page}`, p.url, p.raw);
          all.push(...p.trials);
          if (!p.nextPageToken) break;
          pageToken = p.nextPageToken;
        }
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        failures.push(`ClinicalTrials.gov: ${error.kind}`);
      }
      return { all, failures };
    });

    const recallStep = await ctx.step(`recalls-${day}`, async () => {
      const all: RecallRecord[] = [];
      const failures: string[] = [];
      const from = addDays(day, -RECALL_LOOKBACK_DAYS);
      for (const product of ["drug", "device"] as const satisfies readonly RecallProduct[]) {
        try {
          for (let page = 0; page < MAX_PAGES; page++) {
            const p = await deps.fetchRecalls({ product, reportedFrom: from, reportedTo: day, limit: PAGE_SIZE, skip: page * PAGE_SIZE });
            if (p.raw) await deps.saveRaw(OPENFDA_PROVIDER_ID, `${product}/enforcement/${from}/${day}/${page}`, p.url, p.raw);
            all.push(...p.recalls);
            if (p.skip + p.recalls.length >= p.total || p.recalls.length === 0) break;
          }
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          failures.push(`openFDA ${product}: ${error.kind}`);
        }
      }
      return { all, failures };
    });
    const trials = trialStep.all;
    const recalls = recallStep.all;
    const failures = [...trialStep.failures, ...recallStep.failures];

    const t = trialEvents(trials, match, trialsFrom);
    const r = recallEvents(recalls, match);
    const found = [...t.found, ...r.found];
    let stored = 0;
    for (const source of [CLINICAL_TRIALS_PROVIDER_ID, OPENFDA_PROVIDER_ID]) {
      stored += await deps.record(
        source,
        found.filter((f) => f.source === source).map((f) => f.event),
      );
    }

    let signals = 0;
    const warnings = found.filter((f) => f.signal !== null);
    if (warnings.length > 0) {
      for (const userId of await deps.users()) {
        const followed = await deps.followed(userId);
        const ideas = deps.ideasFor(userId);
        for (const f of warnings) {
          const securityId = f.event.securityIds[0]!;
          if (!followed.has(securityId)) continue;
          const out = await ideas.recordSignal(securityId, f.signal!, `${f.source}:${f.event.externalId}`, day);
          if (out.recorded) signals++;
        }
      }
    }

    const summary = {
      day,
      trialsRead: trials.length,
      recallsRead: recalls.length,
      matched: found.length,
      unmatchedTrials: t.unmatched,
      unmatchedRecalls: r.unmatched,
      eventsStored: stored,
      signalsRecorded: signals,
      failures,
    };
    // Both sources down is a failed run, so job health flags it; one down is reported in the result.
    if (failures.length > 0 && trials.length === 0 && recalls.length === 0) throw new Error(`Public records unavailable: ${failures.join("; ")}`);
    return summary;
  };
}
