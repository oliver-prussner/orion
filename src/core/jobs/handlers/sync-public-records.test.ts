import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { ProviderError } from "@/core/marketdata";
import type { Signal } from "@/core/research/signals";
import type { TrialRecord, TrialsPage } from "@/core/sources/public-records/clinical-trials";
import type { RecallRecord, RecallsPage } from "@/core/sources/public-records/openfda-recalls";
import type { TenementRecord, TenementsPage } from "@/core/sources/public-records/wa-tenements";
import type { JobContext } from "../runner";
import { syncPublicRecordsHandler, type PublicRecordsDeps } from "./sync-public-records";

const ctx = (day = "2026-12-24") => ({ job: { payload: { day } } as unknown as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() }) as JobContext;

const trial = (over: Partial<TrialRecord>): TrialRecord => ({
  nctId: "NCT00000001",
  title: "A Phase 3 study of drug X",
  status: "ACTIVE_NOT_RECRUITING",
  whyStopped: null,
  phases: ["PHASE3"],
  sponsor: "Example Biotech Ltd",
  sponsorClass: "INDUSTRY",
  collaborators: [],
  interventions: [],
  enrollment: 300,
  primaryCompletion: null,
  resultsFirstPosted: null,
  firstPosted: "2024-01-01",
  lastUpdatePosted: "2026-12-22",
  ...over,
});

const recall = (over: Partial<RecallRecord>): RecallRecord => ({
  recallNumber: "D-0001-2027",
  eventId: "1",
  product: "drug",
  classification: "Class I",
  status: "Ongoing",
  firm: "Example Pharma Inc.",
  names: ["Example Pharma Inc."],
  brands: [],
  description: "Tablets 10 mg",
  reason: "Contamination",
  quantity: null,
  voluntary: true,
  initiatedOn: "2026-12-01",
  classifiedOn: "2026-12-15",
  reportedOn: "2026-12-16",
  ...over,
});

const tenement = (over: Partial<TenementRecord>): TenementRecord => ({
  tenementId: "M 99/1",
  type: "MINING LEASE",
  status: "live",
  holders: ["OTHER CO LTD"],
  startedOn: "2025-03-01",
  grantedOn: "2026-12-18",
  endedOn: "2047-12-17",
  deathReason: null,
  extractedOn: "2026-12-23",
  ...over,
});

const listings = [
  { id: "sec-bio", exchangeCode: "ASX", ticker: "EXB", name: "EXAMPLE BIOTECH LIMITED" },
  { id: "sec-pharma", exchangeCode: "NYSE", ticker: "EXP", name: "Example Pharma Inc" },
  { id: "sec-other", exchangeCode: "ASX", ticker: "OTH", name: "Other Co Ltd" },
];

function deps(over: Partial<PublicRecordsDeps> & { trials?: TrialRecord[]; recalls?: RecallRecord[]; tenements?: TenementRecord[] } = {}) {
  const recorded: { source: string; items: readonly ProviderEvent[] }[] = [];
  const signals: { userId: string; securityId: string; signal: Signal; reference: string }[] = [];
  const raw: string[] = [];
  const d: PublicRecordsDeps = {
    fetchTrials: async () => ({ trials: over.trials ?? [], totalCount: null, nextPageToken: null, raw: "{}", url: "t" }) satisfies TrialsPage,
    fetchRecalls: async (q) => ({ recalls: q.product === "drug" ? (over.recalls ?? []) : [], total: q.product === "drug" ? (over.recalls ?? []).length : 0, skip: 0, lastUpdated: "2026-12-16", raw: "{}", url: "r" }) satisfies RecallsPage,
    fetchTenements: async (q) =>
      ({
        tenements: (over.tenements ?? []).filter((t) => (q.kind === "applied" ? t.status === "pending" : q.kind === "granted" ? t.status === "live" : t.status === "dead")),
        more: false,
        raw: "{}",
        url: "w",
      }) satisfies TenementsPage,
    saveRaw: async (_p, key) => void raw.push(key),
    listings: async () => listings,
    record: async (source, items) => {
      recorded.push({ source, items });
      return items.length;
    },
    users: async () => ["alice", "bob"],
    followed: async (userId) => new Set(userId === "alice" ? ["sec-bio", "sec-pharma"] : ["sec-other"]),
    ideasFor: (userId) => ({
      recordSignal: async (securityId, signal, reference) => {
        signals.push({ userId, securityId, signal, reference });
        return { recorded: true, openedIdea: false, wroteCard: true };
      },
    }),
    ...over,
  };
  return { d, recorded, signals, raw };
}

describe("sync-public-records", () => {
  it("reads recalls far enough back to find a report openFDA published weeks late", async () => {
    const asked: { reportedFrom: string; reportedTo: string }[] = [];
    // openFDA on 29 Dec 2026: the newest report was dated 9 Dec.
    const late = recall({ reportedOn: "2026-12-09" });
    const { d, signals } = deps({
      fetchRecalls: async (q) => {
        asked.push(q);
        const recalls = q.product === "drug" && q.reportedFrom <= late.reportedOn ? [late] : [];
        return { recalls, total: recalls.length, skip: 0, lastUpdated: "2026-12-16", raw: "{}", url: "r" };
      },
    });
    const c = ctx();
    await syncPublicRecordsHandler(d)({ ...c, job: { ...c.job, payload: { day: "2026-12-29" } } });
    expect(asked[0]).toMatchObject({ reportedFrom: "2026-11-14", reportedTo: "2026-12-29" });
    expect(signals.length).toBeGreaterThan(0);
  });

  it("stores matched trial changes and Class I recalls as events, and warns only followers", async () => {
    const { d, recorded, signals, raw } = deps({
      trials: [
        trial({ nctId: "NCT00000001", status: "TERMINATED", whyStopped: "Futility" }),
        trial({ nctId: "NCT00000002", status: "COMPLETED", resultsFirstPosted: "2026-12-20" }),
        // Results posted long ago: the update is not news about results.
        trial({ nctId: "NCT00000003", status: "ACTIVE_NOT_RECRUITING", resultsFirstPosted: "2020-01-01" }),
        trial({ nctId: "NCT00000004", status: "TERMINATED", sponsor: "Unlisted Private Pharma GmbH" }),
        trial({ nctId: "NCT00000005", status: "WITHDRAWN", sponsor: "Unlisted Private Pharma GmbH", collaborators: ["Other Co Ltd"] }),
      ],
      recalls: [recall({}), recall({ recallNumber: "D-0002-2027", firm: "Nobody Listed LLC", names: ["Nobody Listed LLC"] })],
    });
    const out = await syncPublicRecordsHandler(d)(ctx());
    expect(out).toMatchObject({ trialsRead: 5, recallsRead: 2, matched: 5, unmatchedTrials: 1, unmatchedRecalls: 1, eventsStored: 5, signalsRecorded: 3, failures: [] });
    const trials = recorded.find((r) => r.source === "clinicaltrials-gov")!.items;
    expect(trials.map((e) => [e.externalId, e.securityIds[0], e.materiality])).toEqual([
      ["NCT00000001:stopped", "sec-bio", "material"],
      ["NCT00000002:completed", "sec-bio", "notable"],
      ["NCT00000002:results_posted", "sec-bio", "notable"],
      ["NCT00000005:stopped", "sec-other", "material"],
    ]);
    expect(trials[0]).toMatchObject({ kind: "public_record", occurredOn: "2026-12-22", title: "EXB: Phase 3 study terminated: Futility (NCT00000001)", url: "https://clinicaltrials.gov/study/NCT00000001" });
    expect(trials[0]!.details).toMatchObject({ leaning: "negative", attribution: expect.stringContaining("ClinicalTrials.gov") });
    const recalls = recorded.find((r) => r.source === "openfda")!.items;
    expect(recalls.map((e) => [e.externalId, e.securityIds[0], e.title])).toEqual([["drug:D-0001-2027", "sec-pharma", "EXP: FDA Class I drug recall D-0001-2027"]]);
    // Alice follows EXB and EXP; Bob follows OTH. Completions and results are events, not signals.
    expect(signals.map((s) => [s.userId, s.securityId, s.signal.kind, s.signal.direction, s.reference])).toEqual([
      ["alice", "sec-bio", "trial_stopped", "warning", "clinicaltrials-gov:NCT00000001:stopped"],
      ["alice", "sec-pharma", "serious_recall", "warning", "openfda:drug:D-0001-2027"],
      ["bob", "sec-other", "trial_stopped", "warning", "clinicaltrials-gov:NCT00000005:stopped"],
    ]);
    expect(signals[0]!.signal.firstAvailableOn).toBe("2026-12-22");
    expect(raw).toEqual([
      "studies/updated-from/2026-12-17/0",
      "drug/enforcement/2026-11-09/2026-12-24/0",
      "device/enforcement/2026-11-09/2026-12-24/0",
      "applied/2026-12-10/0",
      "granted/2026-12-10/0",
      "dead/2026-12-10/0",
    ]);
  });

  it("stores WA mining lease changes of listed holders, with a grant as an opportunity and a surrender as a warning", async () => {
    const { d, recorded, signals } = deps({
      tenements: [
        tenement({}),
        tenement({ tenementId: "M 99/2", status: "pending", grantedOn: null, startedOn: "2026-12-20", holders: ["EXAMPLE BIOTECH LIMITED"] }),
        tenement({ tenementId: "M 99/3", status: "dead", grantedOn: null, endedOn: "2026-12-19", deathReason: "Surrendered" }),
        tenement({ tenementId: "M 99/4", holders: ["UNLISTED PROSPECTING PTY LTD"] }),
      ],
    });
    const out = await syncPublicRecordsHandler(d)(ctx());
    expect(out).toMatchObject({ tenementsRead: 4, unmatchedTenements: 1, eventsStored: 3, signalsRecorded: 2, failures: [] });
    const events = recorded.find((r) => r.source === "wa-tenements")!.items;
    expect(events.map((e) => [e.externalId, e.securityIds[0], e.occurredOn, e.materiality])).toEqual([
      ["mining_lease_granted:M 99/1", "sec-other", "2026-12-18", "notable"],
      ["mining_lease_ended:M 99/3", "sec-other", "2026-12-19", "notable"],
      ["mining_lease_applied:M 99/2", "sec-bio", "2026-12-20", "notable"],
    ]);
    expect(events[0]).toMatchObject({ kind: "public_record", title: "OTH: mining lease M 99/1 granted to OTHER CO LTD (WA)", details: { record: "wa_tenement", attribution: expect.stringContaining("CC BY 4.0") } });
    // Bob follows OTH; an application is an event to read, not a signal.
    expect(signals.map((s) => [s.userId, s.securityId, s.signal.kind, s.signal.direction])).toEqual([
      ["bob", "sec-other", "mining_lease_granted", "opportunity"],
      ["bob", "sec-other", "mining_lease_ended", "warning"],
    ]);
    expect(signals[1]!.signal.summary).toBe("WA mining lease M 99/3 held by OTHER CO LTD ended (surrendered)");
  });

  it("keeps going when one source fails, and fails the run when all do", async () => {
    const down = async () => {
      throw new ProviderError("x", "unavailable", "down");
    };
    const one = deps({ fetchTrials: down, recalls: [recall({})] });
    expect(await syncPublicRecordsHandler(one.d)(ctx())).toMatchObject({ recallsRead: 1, eventsStored: 1, failures: ["ClinicalTrials.gov: unavailable"] });
    const both = deps({ fetchTrials: down, fetchRecalls: down, fetchTenements: down });
    await expect(syncPublicRecordsHandler(both.d)(ctx())).rejects.toThrow(/Public records unavailable/);
  });

  it("follows trial pages and needs a day", async () => {
    const tokens: (string | undefined)[] = [];
    const paged = deps({
      fetchTrials: async (q) => {
        tokens.push(q.pageToken);
        return { trials: [], totalCount: null, nextPageToken: tokens.length < 2 ? "next" : null, raw: "{}", url: "t" };
      },
    });
    await syncPublicRecordsHandler(paged.d)(ctx());
    expect(tokens).toEqual([undefined, "next"]);
    await expect(syncPublicRecordsHandler(paged.d)({ ...ctx(), job: { payload: {} } } as unknown as JobContext)).rejects.toThrow(/needs a day/);
  });
});
