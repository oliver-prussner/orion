import { z } from "zod";
import { ProviderError } from "@/core/marketdata/errors";
import { fetchProviderText, type FetchLike } from "@/core/marketdata/http";

/**
 * ClinicalTrials.gov (US National Library of Medicine), API v2, free and keyless.
 * Early-signal source for drug developers: a late-stage study that stops early,
 * finishes, or posts results often moves its sponsor's shares before or as the
 * company announces it. Terms: cite ClinicalTrials.gov, the date the records were
 * retrieved, and say if the record was changed (CLINICAL_TRIALS_ATTRIBUTION).
 */
export const CLINICAL_TRIALS_PROVIDER_ID = "clinicaltrials-gov";
export const CLINICAL_TRIALS_BASE_URL = "https://clinicaltrials.gov/api/v2/studies";
export const CLINICAL_TRIALS_ATTRIBUTION =
  "Source: ClinicalTrials.gov, U.S. National Library of Medicine, retrieved on the date shown; Orion keeps the record as received and shows only selected fields.";

const P = CLINICAL_TRIALS_PROVIDER_ID;

/** The fields asked for, so responses stay small. */
export const TRIAL_FIELDS = [
  "NCTId",
  "BriefTitle",
  "OverallStatus",
  "WhyStopped",
  "Phase",
  "LeadSponsorName",
  "LeadSponsorClass",
  "CollaboratorName",
  "PrimaryCompletionDate",
  "PrimaryCompletionDateType",
  "CompletionDate",
  "ResultsFirstPostDate",
  "LastUpdatePostDate",
  "LastUpdatePostDateType",
  "EnrollmentCount",
  "StudyFirstPostDate",
  "InterventionName",
] as const;

export const TRIAL_STATUSES = [
  "NOT_YET_RECRUITING",
  "RECRUITING",
  "ENROLLING_BY_INVITATION",
  "ACTIVE_NOT_RECRUITING",
  "SUSPENDED",
  "TERMINATED",
  "COMPLETED",
  "WITHDRAWN",
  "UNKNOWN",
  "AVAILABLE",
  "NO_LONGER_AVAILABLE",
  "TEMPORARILY_NOT_AVAILABLE",
  "APPROVED_FOR_MARKETING",
  "WITHHELD",
] as const;
export type TrialStatus = (typeof TRIAL_STATUSES)[number];

/** Dates come as YYYY, YYYY-MM or YYYY-MM-DD. */
const PartialDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/);
const DateStruct = z.object({ date: PartialDate, type: z.string().max(20).optional() });
const Name = z.string().max(500);

const Study = z.object({
  protocolSection: z.object({
    identificationModule: z.object({ nctId: z.string().regex(/^NCT\d{8}$/), briefTitle: z.string().max(1000) }),
    statusModule: z.object({
      overallStatus: z.enum(TRIAL_STATUSES),
      whyStopped: z.string().max(2000).optional(),
      primaryCompletionDateStruct: DateStruct.optional(),
      completionDateStruct: DateStruct.optional(),
      studyFirstPostDateStruct: DateStruct.optional(),
      resultsFirstPostDateStruct: DateStruct.optional(),
      lastUpdatePostDateStruct: DateStruct,
    }),
    sponsorCollaboratorsModule: z.object({
      leadSponsor: z.object({ name: Name, class: z.string().max(40).optional() }),
      collaborators: z.array(z.object({ name: Name })).max(200).optional(),
    }),
    designModule: z
      .object({
        phases: z.array(z.string().max(20)).max(5).optional(),
        enrollmentInfo: z.object({ count: z.number().int().nonnegative().optional() }).optional(),
      })
      .optional(),
    armsInterventionsModule: z.object({ interventions: z.array(z.object({ name: Name })).max(200).optional() }).optional(),
  }),
});

const StudiesPage = z.object({
  totalCount: z.number().int().nonnegative().optional(),
  studies: z.array(Study).max(1000),
  nextPageToken: z.string().max(200).optional(),
});

/** One study as Orion keeps it: the fields that decide whether its sponsor's shares may move. */
export interface TrialRecord {
  readonly nctId: string;
  readonly title: string;
  readonly status: TrialStatus;
  readonly whyStopped: string | null;
  readonly phases: readonly string[];
  readonly sponsor: string;
  readonly sponsorClass: string | null;
  readonly collaborators: readonly string[];
  readonly interventions: readonly string[];
  readonly enrollment: number | null;
  /** YYYY, YYYY-MM or YYYY-MM-DD, as the registry gives it. */
  readonly primaryCompletion: { readonly date: string; readonly actual: boolean } | null;
  readonly resultsFirstPosted: string | null;
  readonly firstPosted: string | null;
  readonly lastUpdatePosted: string;
}

export interface TrialsPage {
  readonly trials: TrialRecord[];
  readonly totalCount: number | null;
  readonly nextPageToken: string | null;
  /** Body exactly as received, for the raw store. */
  readonly raw: string;
  readonly url: string;
}

function toRecord(s: z.infer<typeof Study>): TrialRecord {
  const p = s.protocolSection;
  const st = p.statusModule;
  return {
    nctId: p.identificationModule.nctId,
    title: p.identificationModule.briefTitle,
    status: st.overallStatus,
    whyStopped: st.whyStopped?.trim() || null,
    phases: p.designModule?.phases ?? [],
    sponsor: p.sponsorCollaboratorsModule.leadSponsor.name,
    sponsorClass: p.sponsorCollaboratorsModule.leadSponsor.class ?? null,
    collaborators: (p.sponsorCollaboratorsModule.collaborators ?? []).map((c) => c.name),
    interventions: (p.armsInterventionsModule?.interventions ?? []).map((i) => i.name),
    enrollment: p.designModule?.enrollmentInfo?.count ?? null,
    primaryCompletion: st.primaryCompletionDateStruct ? { date: st.primaryCompletionDateStruct.date, actual: st.primaryCompletionDateStruct.type === "ACTUAL" } : null,
    resultsFirstPosted: st.resultsFirstPostDateStruct?.date ?? null,
    firstPosted: st.studyFirstPostDateStruct?.date ?? null,
    lastUpdatePosted: st.lastUpdatePostDateStruct.date,
  };
}

export interface TrialQuery {
  /** Records updated on or after this date (YYYY-MM-DD). */
  readonly updatedFrom: string;
  /** Industry-sponsored studies only (listed companies), the default. */
  readonly industryOnly?: boolean;
  /** Phase 2 and 3 only, the default: earlier phases rarely move a share price. */
  readonly lateStageOnly?: boolean;
  readonly pageSize?: number;
  readonly pageToken?: string;
}

/** The request URL. Exported for tests; holds no secret. */
export function trialsUrl(q: TrialQuery): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.updatedFrom)) throw new ProviderError(P, "unsupported", "updatedFrom must be YYYY-MM-DD");
  const filter = [`AREA[LastUpdatePostDate]RANGE[${q.updatedFrom},MAX]`];
  if (q.industryOnly ?? true) filter.push("AREA[LeadSponsorClass]INDUSTRY");
  if (q.lateStageOnly ?? true) filter.push("(AREA[Phase]PHASE2 OR AREA[Phase]PHASE3)");
  const params = new URLSearchParams({
    format: "json",
    countTotal: "true",
    pageSize: String(Math.min(Math.max(q.pageSize ?? 100, 1), 1000)),
    sort: "LastUpdatePostDate",
    fields: TRIAL_FIELDS.join("|"),
    "filter.advanced": filter.join(" AND "),
  });
  if (q.pageToken) params.set("pageToken", q.pageToken);
  return `${CLINICAL_TRIALS_BASE_URL}?${params.toString()}`;
}

/** Parses one page of the studies endpoint. Every problem becomes a ProviderError. */
export function parseTrialsPage(raw: string, url: string): TrialsPage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new ProviderError(P, "invalid_response", "studies: body is not JSON", { cause: error });
  }
  const parsed = StudiesPage.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ProviderError(P, "invalid_response", `studies: ${issue ? `${issue.path.join(".")} ${issue.message}` : "unexpected shape"}`);
  }
  return {
    trials: parsed.data.studies.map(toRecord),
    totalCount: parsed.data.totalCount ?? null,
    nextPageToken: parsed.data.nextPageToken ?? null,
    raw,
    url,
  };
}

/** Fetches one page of studies updated since a date, newest update last. */
export async function fetchTrialUpdates(q: TrialQuery, fetchImpl: FetchLike = fetch): Promise<TrialsPage> {
  const url = trialsUrl(q);
  const { body } = await fetchProviderText(P, url, "studies updated since " + q.updatedFrom, {
    fetchImpl,
    headers: { Accept: "application/json", "User-Agent": "Orion (private, non-commercial research tool)" },
  });
  return parseTrialsPage(body, url);
}

/** What changed in a study that could move its sponsor's shares. */
export type TrialChangeKind = "stopped" | "results_posted" | "completed" | "primary_completion_reached";

export interface TrialChange {
  readonly kind: TrialChangeKind;
  /** Plain words for the event title, e.g. "Phase 3 study terminated: lack of efficacy". */
  readonly summary: string;
  /**
   * Which way the news usually points. Only an early stop has a usual direction (down);
   * completion and posted results can go either way until the outcome is read.
   */
  readonly leaning: "negative" | "unknown";
}

const STOPPED: readonly TrialStatus[] = ["TERMINATED", "SUSPENDED", "WITHDRAWN"];
const FINISHED: readonly TrialStatus[] = ["COMPLETED", ...STOPPED];

function phaseLabel(phases: readonly string[]): string {
  const nums = phases.map((p) => p.replace(/^PHASE/, "")).filter((p) => /^\d$/.test(p));
  return nums.length > 0 ? `Phase ${nums.join("/")}` : "Study";
}

/**
 * The changes between the last stored version of a study and the new one. With no stored
 * version (first time Orion sees it), only a study that has already stopped, finished or
 * posted results counts, so the first run does not flood the log with ongoing studies.
 */
export function trialChanges(previous: TrialRecord | null, current: TrialRecord): TrialChange[] {
  if (previous && previous.nctId !== current.nctId) throw new Error(`Comparing ${previous.nctId} with ${current.nctId}`);
  const label = phaseLabel(current.phases);
  const out: TrialChange[] = [];
  const statusChanged = !previous || previous.status !== current.status;
  if (statusChanged && STOPPED.includes(current.status) && !(previous && STOPPED.includes(previous.status))) {
    const why = current.whyStopped ? `: ${current.whyStopped.slice(0, 200)}` : "";
    out.push({ kind: "stopped", summary: `${label} study ${current.status.toLowerCase()}${why}`, leaning: "negative" });
  }
  if (statusChanged && current.status === "COMPLETED" && !(previous && FINISHED.includes(previous.status))) {
    out.push({ kind: "completed", summary: `${label} study completed`, leaning: "unknown" });
  }
  if (current.resultsFirstPosted && !previous?.resultsFirstPosted) {
    out.push({ kind: "results_posted", summary: `${label} study results posted`, leaning: "unknown" });
  }
  // A study still running whose primary completion just became actual: top-line data is due.
  if (previous && current.primaryCompletion?.actual && !previous.primaryCompletion?.actual && !FINISHED.includes(current.status)) {
    out.push({ kind: "primary_completion_reached", summary: `${label} study reached primary completion; results due`, leaning: "unknown" });
  }
  return out;
}

/** The study's public page, for event links. */
export function trialUrl(nctId: string): string {
  return `https://clinicaltrials.gov/study/${nctId}`;
}
