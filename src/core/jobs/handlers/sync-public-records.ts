import { addDays, plainDate, type PlainDate } from "@/core/finance";
import type { IdeasRepository } from "@/core/db/repositories/ideas";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { ProviderError } from "@/core/marketdata";
import { companyMatcher, type MatchableListing } from "@/core/research/company-match";
import { miningLeaseEndedSignal, miningLeaseGrantedSignal, seriousRecallSignal, trialStoppedSignal, type Signal } from "@/core/research/signals";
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
import {
  tenementChanges,
  WA_TENEMENTS_ATTRIBUTION,
  WA_TENEMENTS_DATASET_URL,
  WA_TENEMENTS_PROVIDER_ID,
  type TenementQuery,
  type TenementRecord,
  type TenementsPage,
} from "@/core/sources/public-records/wa-tenements";
import { PermanentJobError, type JobHandler } from "../runner";

export const SYNC_PUBLIC_RECORDS_JOB = "sync-public-records";
/** Days of registry updates read each run; events are stored once, so the overlap only covers missed runs. */
export const TRIAL_LOOKBACK_DAYS = 7;
/**
 * openFDA refreshes about a week behind the FDA's weekly reports, and later over holidays: on
 * 29 Dec 2026 its newest report was dated 9 Dec, so a two-week window had never found one.
 * Each recall is stored and signalled once, so the overlap only costs one longer page.
 */
export const RECALL_LOOKBACK_DAYS = 45;
/** The WA tenement register is read for the last two weeks of grants, applications and ended titles. */
export const TENEMENT_LOOKBACK_DAYS = 14;
/** Most pages read per source and run (ClinicalTrials.gov pages hold up to 1,000 studies). */
const MAX_PAGES = 3;
const PAGE_SIZE = 1000;

/** Studies that report results move shares on the day the outcome is read, so they are events to read, not signals. */
const TRIAL_MATERIALITY = { stopped: "material", results_posted: "notable", completed: "notable", primary_completion_reached: "info" } as const;

export interface PublicRecordsDeps {
  fetchTrials: (q: TrialQuery) => Promise<TrialsPage>;
  fetchRecalls: (q: RecallQuery) => Promise<RecallsPage>;
  fetchTenements: (q: TenementQuery) => Promise<TenementsPage>;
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

const TENEMENT_CHANGE_LABEL = { mining_lease_applied: "application", mining_lease_granted: "grant", mining_lease_ended: "ended" } as const;

function tenementEvents(records: readonly TenementRecord[], match: (name: string) => MatchableListing | null, since: PlainDate): { found: Found[]; unmatched: number } {
  const found: Found[] = [];
  let unmatched = 0;
  for (const c of tenementChanges(records, since)) {
    const matchedName = c.holders.find((n) => match(n)) ?? null;
    const listing = matchedName ? match(matchedName) : null;
    if (!listing) {
      unmatched++;
      continue;
    }
    const on = plainDate(c.on);
    const input = { tenementId: c.tenementId, type: c.type, holders: c.holders, on, reason: null };
    found.push({
      source: WA_TENEMENTS_PROVIDER_ID,
      event: {
        externalId: `${c.kind}:${c.tenementId}`,
        kind: "public_record",
        category: "other",
        occurredOn: on,
        publishedAt: null,
        title: `${listing.ticker}: ${c.title}`,
        materiality: c.lean === "unknown" ? "info" : "notable",
        url: WA_TENEMENTS_DATASET_URL,
        details: {
          record: "wa_tenement",
          change: c.kind,
          step: TENEMENT_CHANGE_LABEL[c.kind],
          leaning: c.lean,
          tenementId: c.tenementId,
          type: c.type,
          holders: c.holders,
          matchedName,
          attribution: WA_TENEMENTS_ATTRIBUTION,
        },
        securityIds: [listing.id],
      },
      signal:
        c.kind === "mining_lease_granted"
          ? miningLeaseGrantedSignal(input)
          : c.kind === "mining_lease_ended" && c.lean === "negative"
            ? miningLeaseEndedSignal({ ...input, reason: c.reason })
            : null,
    });
  }
  return { found, unmatched };
}

/**
 * Daily early-signal job for free government registers (D-054, split with the
 * government-contracts job): late-stage industry studies on ClinicalTrials.gov that
 * stopped early, finished or posted results, FDA Class I drug and device recalls, and
 * WA mining leases applied for, granted or ended (DEMIRS tenement register).
 * Records whose company matches a listing by whole name become shared events (read by
 * the event pass and the weekly briefing). Early stops, Class I recalls and lost mining
 * leases of a company a user holds or watches are recorded as warning signals, and a
 * granted mining lease as an opportunity signal; each starts the outcome estimate and its
 * grading. A source that fails is reported and the others still run.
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
    const tenementsFrom = addDays(day, -TENEMENT_LOOKBACK_DAYS);
    const tenementStep = await ctx.step(`tenements-${day}`, async () => {
      const all: TenementRecord[] = [];
      const failures: string[] = [];
      for (const kind of ["applied", "granted", "dead"] as const) {
        try {
          let offset = 0;
          for (let page = 0; page < MAX_PAGES; page++) {
            const p = await deps.fetchTenements({ kind, since: tenementsFrom, offset });
            await deps.saveRaw(WA_TENEMENTS_PROVIDER_ID, `${kind}/${tenementsFrom}/${page}`, p.url, p.raw);
            all.push(...p.tenements);
            if (!p.more || p.tenements.length === 0) break;
            offset += p.tenements.length;
          }
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          failures.push(`WA tenements ${kind}: ${error.kind}`);
        }
      }
      return { all, failures };
    });
    const trials = trialStep.all;
    const recalls = recallStep.all;
    const tenements = tenementStep.all;
    const failures = [...trialStep.failures, ...recallStep.failures, ...tenementStep.failures];

    const t = trialEvents(trials, match, trialsFrom);
    const r = recallEvents(recalls, match);
    const w = tenementEvents(tenements, match, tenementsFrom);
    const found = [...t.found, ...r.found, ...w.found];
    let stored = 0;
    for (const source of [CLINICAL_TRIALS_PROVIDER_ID, OPENFDA_PROVIDER_ID, WA_TENEMENTS_PROVIDER_ID]) {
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
      tenementsRead: tenements.length,
      matched: found.length,
      unmatchedTrials: t.unmatched,
      unmatchedRecalls: r.unmatched,
      unmatchedTenements: w.unmatched,
      eventsStored: stored,
      signalsRecorded: signals,
      failures,
    };
    // Every source down is a failed run, so job health flags it; one down is reported in the result.
    if (failures.length > 0 && trials.length === 0 && recalls.length === 0 && tenements.length === 0) throw new Error(`Public records unavailable: ${failures.join("; ")}`);
    return summary;
  };
}
