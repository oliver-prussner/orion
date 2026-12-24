import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderError } from "@/core/marketdata/errors";
import { fetchTrialUpdates, parseTrialsPage, trialChanges, trialsUrl, type TrialRecord } from "./clinical-trials";
import { fetchRecalls, parseRecallsPage, recallsUrl } from "./openfda-recalls";

// Fixtures are real responses recorded by the provider evaluation (part "early-signals", 24 Dec 2026).
const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf8");
const respond = (status: number, body: string) => async () => new Response(body, { status });

describe("ClinicalTrials.gov", () => {
  it("builds the late-stage industry query", () => {
    const url = new URL(trialsUrl({ updatedFrom: "2026-12-17", pageSize: 50, pageToken: "abc" }));
    expect(url.origin + url.pathname).toBe("https://clinicaltrials.gov/api/v2/studies");
    expect(url.searchParams.get("filter.advanced")).toBe("AREA[LastUpdatePostDate]RANGE[2026-12-17,MAX] AND AREA[LeadSponsorClass]INDUSTRY AND (AREA[Phase]PHASE2 OR AREA[Phase]PHASE3)");
    expect(url.searchParams.get("pageSize")).toBe("50");
    expect(url.searchParams.get("pageToken")).toBe("abc");
    expect(url.searchParams.get("fields")).toContain("WhyStopped");
    expect(() => trialsUrl({ updatedFrom: "17/12/2026" })).toThrow(ProviderError);
  });

  it("reads a recorded page of updated studies", () => {
    const page = parseTrialsPage(fixture("clinicaltrials-recent.json"), "u");
    expect(page.totalCount).toBe(665);
    expect(page.nextPageToken).not.toBeNull();
    expect(page.trials).toHaveLength(3);
    expect(page.trials[1]).toMatchObject({
      nctId: "NCT01946204",
      status: "ACTIVE_NOT_RECRUITING",
      phases: ["PHASE3"],
      sponsor: "Aragon Pharmaceuticals, Inc.",
      sponsorClass: "INDUSTRY",
      enrollment: 1207,
      primaryCompletion: { date: "2017-05-19", actual: true },
      resultsFirstPosted: "2018-06-19",
      lastUpdatePosted: "2026-12-22",
    });
    expect(page.trials[0]!.collaborators).toEqual(["Peking University Cancer Hospital & Institute"]);
    expect(page.trials[0]!.interventions).toContain("Cisplatin Injection");
  });

  it("accepts month-only dates and reads a sponsor search", () => {
    const page = parseTrialsPage(fixture("clinicaltrials-sponsor.json"), "u");
    expect(page.totalCount).toBe(145);
    expect(page.trials[0]).toMatchObject({ nctId: "NCT01034904", status: "COMPLETED", primaryCompletion: { date: "2013-07", actual: true } });
  });

  it("turns bad bodies and HTTP failures into provider errors", async () => {
    expect(() => parseTrialsPage("<html>", "u")).toThrow(/not JSON/);
    expect(() => parseTrialsPage(JSON.stringify({ studies: [{ protocolSection: {} }] }), "u")).toThrow(/invalid_response/);
    await expect(fetchTrialUpdates({ updatedFrom: "2026-12-17" }, respond(503, ""))).rejects.toMatchObject({ kind: "unavailable", retryable: true });
    const page = await fetchTrialUpdates({ updatedFrom: "2026-12-17" }, respond(200, fixture("clinicaltrials-recent.json")));
    expect(page.trials).toHaveLength(3);
  });

  const base: TrialRecord = {
    nctId: "NCT00000001",
    title: "A Phase 3 study",
    status: "ACTIVE_NOT_RECRUITING",
    whyStopped: null,
    phases: ["PHASE3"],
    sponsor: "Example Pharma Ltd",
    sponsorClass: "INDUSTRY",
    collaborators: [],
    interventions: [],
    enrollment: 400,
    primaryCompletion: { date: "2027-03", actual: false },
    resultsFirstPosted: null,
    firstPosted: "2024-01-02",
    lastUpdatePosted: "2026-12-01",
  };

  it("finds the changes that matter: an early stop leans negative, the rest wait for the outcome", () => {
    expect(trialChanges(base, { ...base, lastUpdatePosted: "2026-12-20", enrollment: 410 })).toEqual([]);
    expect(trialChanges(base, { ...base, status: "TERMINATED", whyStopped: "Futility at interim analysis" })).toEqual([
      { kind: "stopped", summary: "Phase 3 study terminated: Futility at interim analysis", leaning: "negative" },
    ]);
    expect(trialChanges(base, { ...base, status: "COMPLETED", resultsFirstPosted: "2026-12-20" })).toEqual([
      { kind: "completed", summary: "Phase 3 study completed", leaning: "unknown" },
      { kind: "results_posted", summary: "Phase 3 study results posted", leaning: "unknown" },
    ]);
    expect(trialChanges(base, { ...base, primaryCompletion: { date: "2026-12-15", actual: true } })).toEqual([
      { kind: "primary_completion_reached", summary: "Phase 3 study reached primary completion; results due", leaning: "unknown" },
    ]);
    // Already stopped: a later edit is not news again.
    const stopped = { ...base, status: "SUSPENDED" as const };
    expect(trialChanges(stopped, { ...stopped, status: "TERMINATED" })).toEqual([]);
    expect(() => trialChanges(base, { ...base, nctId: "NCT00000002" })).toThrow();
  });

  it("on first sight counts only studies that have stopped, finished or posted results", () => {
    expect(trialChanges(null, base)).toEqual([]);
    expect(trialChanges(null, { ...base, primaryCompletion: { date: "2026-12-15", actual: true } })).toEqual([]);
    expect(trialChanges(null, { ...base, phases: ["PHASE2", "PHASE3"], status: "WITHDRAWN" }).map((c) => c.summary)).toEqual(["Phase 2/3 study withdrawn"]);
  });
});

describe("openFDA recalls", () => {
  it("builds a Class I query over report dates, oldest first", () => {
    expect(recallsUrl({ product: "drug", reportedFrom: "2026-12-01", reportedTo: "2026-12-07", limit: 50 })).toBe(
      "https://api.fda.gov/drug/enforcement.json?search=classification:%22Class+I%22+AND+report_date:[20261201+TO+20261207]&sort=report_date:asc&limit=50&skip=0",
    );
    expect(recallsUrl({ product: "device", reportedFrom: "2026-12-01", reportedTo: "2026-12-01", classes: ["Class I", "Class II"] })).toContain(
      "search=(classification:%22Class+I%22+classification:%22Class+II%22)+AND+report_date:[20261201+TO+20261201]",
    );
    expect(() => recallsUrl({ product: "drug", reportedFrom: "20261201", reportedTo: "2026-12-07" })).toThrow(ProviderError);
  });

  it("reads a recorded device recall", () => {
    const page = parseRecallsPage(fixture("openfda-device-recalls.json"), "u", "device");
    expect(page).toMatchObject({ total: 3721, skip: 0, lastUpdated: "2026-12-16" });
    expect(page.recalls[0]).toMatchObject({
      recallNumber: "Z-0529-2027",
      eventId: "100205",
      product: "device",
      classification: "Class I",
      status: "Ongoing",
      firm: "COMPACT MEDICAL INC.",
      names: ["COMPACT MEDICAL INC."],
      quantity: "8448 total",
      voluntary: true,
      initiatedOn: "2026-09-26",
      classifiedOn: "2026-12-02",
      reportedOn: "2026-12-09",
    });
    expect(page.recalls[0]!.reason).toMatch(/^A hole may develop/);
  });

  it("treats openFDA's 404 as no recalls and other failures as provider errors", async () => {
    const q = { product: "drug" as const, reportedFrom: "2026-12-01", reportedTo: "2026-12-02" };
    expect((await fetchRecalls(q, respond(404, '{"error":{"code":"NOT_FOUND"}}'))).recalls).toEqual([]);
    await expect(fetchRecalls(q, respond(429, ""))).rejects.toMatchObject({ kind: "rate_limited" });
    await expect(fetchRecalls(q, respond(200, '{"meta":{}}'))).rejects.toMatchObject({ kind: "invalid_response" });
  });
});
