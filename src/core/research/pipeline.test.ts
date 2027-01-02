import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { FirstLook } from "./first-looks";
import { asxCompanies, asxToSweep, costByStage, costPerQualified, fullCasesWithoutLead, goesStraightToDeep, knownCompanies, marketSplit, newestLeads, ownedWithoutResearch, pipelineWarnings, PRIORITY_WEIGHTS, priorityOf, sourceYields, stageCounts, waitingAfter, whyNotAgain, type PriorityScores, type ResearchLead, type ResearchRun } from "./pipeline";

// Made-up companies.
const TODAY = plainDate("2027-02-01");
const NOW = new Date("2027-02-01T05:00:00Z");
const lead = (over: Partial<ResearchLead> = {}): ResearchLead => ({ exchangeCode: "ASX", ticker: "MADE", companyName: "Made Up Ltd", stage: "screen", outcome: "reject", recordedOn: plainDate("2027-01-20"), source: "contract", whatHappened: "Won a contract.", eventOn: null, evidenceUrl: null, scores: null, priority: null, actBy: null, reason: "Too dear.", risk: null, reopenWhen: null, ...over });
const look = (over: Partial<FirstLook> = {}): FirstLook => ({ exchangeCode: "ASX", ticker: "LOOK", companyName: "Looked At Ltd", lookedOn: plainDate("2027-01-10"), currency: "AUD", price: toDecimal("1"), priceDate: plainDate("2027-01-10"), values: null, verdict: "set_aside", reason: "Weak cash.", lookAgainBelow: null, lookAgainWhen: null, ...over });
const run = (over: Partial<ResearchRun> = {}): ResearchRun => ({ id: "r", kind: "daily", startedAt: new Date("2027-01-31T05:00:00Z"), finishedAt: new Date("2027-01-31T06:00:00Z"), sessionId: null, summary: "s", repeats: 0, stageTokens: null, bestSource: null, wasted: null, missed: null, lesson: null, change: null, tokens: 1, costUsd: toDecimal("4"), ...over });
const scores = (n: number, over: Partial<PriorityScores> = {}): PriorityScores => ({ upside: n, early: n, likelihood: n, catalyst: n, quality: n, downside: n, evidence: n, ...over });
const known = (leads: ResearchLead[], looks: FirstLook[] = []) => knownCompanies(newestLeads(leads), new Map(looks.map((l) => [`${l.exchangeCode}:${l.ticker}`, l])));

describe("priority", () => {
  it("weighs seven judgements to 100", () => {
    expect(Object.values(PRIORITY_WEIGHTS).reduce<number>((a, b) => a + b, 0)).toBe(100);
    expect(priorityOf(scores(5))).toBe(100);
    expect(priorityOf(scores(0))).toBe(0);
    // 25*4/5 + 20*5/5 + 15*3/5 + 15*4/5 + 10*2/5 + 10*1/5 + 5*3/5 = 20+20+9+12+4+2+3
    expect(priorityOf({ upside: 4, early: 5, likelihood: 3, catalyst: 4, quality: 2, downside: 1, evidence: 3 })).toBe(70);
  });
});

describe("not looking twice", () => {
  const found = lead({ stage: "discovery", outcome: "advance" });
  it("refuses a company already rejected, until something newer happens or half a year passes", () => {
    const k = known([lead()]);
    expect(whyNotAgain(k, found, TODAY)).toContain("was rejected on 2027-01-20: Too dear.");
    expect(whyNotAgain(k, { ...found, eventOn: plainDate("2027-01-20") }, TODAY)).not.toBeNull();
    expect(whyNotAgain(k, { ...found, eventOn: plainDate("2027-01-28") }, TODAY)).toBeNull();
    expect(whyNotAgain(k, found, plainDate("2027-08-01"))).toBeNull();
  });
  it("knows a company by its first look, and by its name under another code", () => {
    const k = known([], [look()]);
    expect(whyNotAgain(k, { ...found, ticker: "LOOK" }, TODAY)).toContain("Weak cash.");
    expect(whyNotAgain(k, { ...found, ticker: "NEWC", companyName: "Looked At Limited" }, TODAY)).toContain("as ASX:LOOK");
  });
  it("lets a waiting company go on or stop, but not wait twice", () => {
    const k = known([found]);
    expect(whyNotAgain(k, found, TODAY)).toContain("already waits");
    expect(whyNotAgain(k, { ...found, outcome: "reject" }, TODAY)).toBeNull();
    expect(whyNotAgain(k, lead({ outcome: "advance" }), TODAY)).toBeNull();
  });
  it("brings a company on hold up to date at the screen, not at discovery", () => {
    const k = known([], [look({ verdict: "on_hold" })]);
    expect(whyNotAgain(k, { ...found, ticker: "LOOK" }, TODAY)).toContain("was put on hold");
    expect(whyNotAgain(k, lead({ ticker: "LOOK", outcome: "park" }), TODAY)).toBeNull();
    expect(whyNotAgain(k, lead({ ticker: "LOOK", outcome: "advance" }), TODAY)).toBeNull();
  });
  it("takes the newer of a lead and a look", () => {
    expect(known([lead({ ticker: "LOOK", recordedOn: plainDate("2027-01-05") })], [look()]).get("ASX:LOOK")).toMatchObject({ stage: "assessment", on: "2027-01-10" });
    expect(known([lead({ ticker: "LOOK" })], [look()]).get("ASX:LOOK")).toMatchObject({ stage: "screen" });
  });
});

describe("queues", () => {
  it("gives a full case found before the pipeline its place in the queue, once", () => {
    const full = look({ verdict: "full_case" });
    const looks = new Map([["ASX:LOOK", full]]);
    const waiting = fullCasesWithoutLead(new Map(), looks, TODAY);
    expect(waiting).toMatchObject([{ ticker: "LOOK", stage: "assessment", outcome: "advance", priority: null, recordedOn: "2027-01-10" }]);
    expect(waitingAfter("assessment", waiting, TODAY)).toHaveLength(1);
    const after = (over: Partial<ResearchLead>) => fullCasesWithoutLead(newestLeads([lead({ ticker: "LOOK", ...over })]), looks, TODAY);
    expect(after({ stage: "deep", outcome: "advance", recordedOn: plainDate("2027-01-02") })).toEqual([]);
    expect(after({ stage: "deep", outcome: "reject" })).toEqual([]);
    expect(after({ outcome: "reject", recordedOn: plainDate("2027-01-02") })).toHaveLength(1);
    expect(fullCasesWithoutLead(new Map(), looks, plainDate("2027-08-01"))).toEqual([]);
  });
  it("puts forward companies ollie owns without research, never funds", () => {
    const own = (ticker: string, name: string, type = "stock", exchangeCode = "ASX") => ({ exchangeCode, ticker, name, type });
    const held = [own("TWO", "Two Example Ltd"), own("ONE", "One Example Ltd"), own("ONE", "One Example Ltd"), own("DONE", "Done Example Ltd"), own("DONE", "Other Done Inc", "stock", "NYSE"), own("IDX", "Made Up Index", "etf"), own("MFD", "Made Up Growth Fund")];
    const waiting = ownedWithoutResearch(held, new Set(["ASX:DONE"]), TODAY);
    expect(waiting.map((l) => `${l.exchangeCode}:${l.ticker}`)).toEqual(["ASX:ONE", "NYSE:DONE", "ASX:TWO"]);
    expect(waiting[0]).toMatchObject({ stage: "assessment", outcome: "advance", source: "ollie", priority: null });
  });
  it("puts near dates first, then priority, then the longest waiting", () => {
    const at = (ticker: string, over: Partial<ResearchLead>) => lead({ ticker, outcome: "advance", ...over });
    const waiting = waitingAfter("screen", [at("LOW", { priority: 30 }), at("HIGH", { priority: 80 }), at("SOON", { priority: 10, actBy: plainDate("2027-02-05") }), at("PAST", { priority: 30, actBy: plainDate("2027-01-25"), recordedOn: plainDate("2027-01-02") }), at("DEEP", { stage: "deep" }), lead()], TODAY);
    expect(waiting.map((l) => l.ticker)).toEqual(["SOON", "HIGH", "PAST", "LOW"]);
  });
  it("sends an exceptional or urgent assessment straight to deep research", () => {
    const assessed = lead({ stage: "assessment", outcome: "advance", priority: 74 });
    expect(goesStraightToDeep(assessed, TODAY)).toBe(false);
    expect(goesStraightToDeep({ ...assessed, priority: 75 }, TODAY)).toBe(true);
    expect(goesStraightToDeep({ ...assessed, actBy: plainDate("2027-02-11") }, TODAY)).toBe(true);
    expect(goesStraightToDeep({ ...assessed, outcome: "park", priority: 99 }, TODAY)).toBe(false);
  });
});

describe("measuring", () => {
  const many = (n: number, exchangeCode: string) => Array.from({ length: n }, (_, i) => lead({ exchangeCode, ticker: `T${i}` }));
  it("steers towards 60% Australian", () => {
    expect(marketSplit([], TODAY)).toMatchObject({ asxShare: null, next: "ASX" });
    expect(marketSplit([...many(6, "ASX"), ...many(4, "NYSE")], TODAY)).toMatchObject({ asx: 6, other: 4, next: "US" });
    expect(marketSplit([...many(5, "ASX"), ...many(5, "NYSE")], TODAY).next).toBe("ASX");
    expect(marketSplit(many(5, "ASX").map((l) => ({ ...l, recordedOn: plainDate("2027-01-18") })), TODAY).asx).toBe(0);
  });
  it("counts a company once a stage, by how it ended", () => {
    const leads = [lead({ stage: "assessment", outcome: "advance" }), lead({ outcome: "advance" }), lead({ outcome: "reject" }), lead({ ticker: "TWO", source: "cheap_list" })];
    expect(stageCounts(leads)).toMatchObject([{ companies: 0 }, { stage: "screen", companies: 2, advanced: 1, rejected: 1 }, { companies: 1, advanced: 1 }, { companies: 0 }]);
    expect(sourceYields(leads)).toEqual([{ source: "contract", found: 1, screened: 1, assessed: 1, qualified: 1 }, { source: "cheap_list", found: 1, screened: 1, assessed: 0, qualified: 0 }]);
    expect(costPerQualified(leads, [run(), run({ costUsd: toDecimal("6") }), run({ costUsd: null, tokens: null })])?.toString()).toBe("10");
    expect(costPerQualified([], [run()])).toBeNull();
  });
  it("shares a run's cost between stages by what each added", () => {
    const costs = costByStage([run({ stageTokens: { discovery: 30_000, screen: 10_000 } }), run({ kind: "deep", costUsd: toDecimal("20") }), run({ costUsd: toDecimal("1") })]);
    expect(Object.fromEntries([...costs].map(([k, v]) => [k, v.toString()]))).toEqual({ discovery: "3", screen: "1", deep: "20", "not split": "1" });
  });
  it("warns on spending, on runs that find nothing and on the wrong market, and is quiet when all is well", () => {
    expect(pipelineWarnings([], [run()], TODAY, NOW)).toEqual([]);
    const dear = pipelineWarnings([], [run({ costUsd: toDecimal("160") })], TODAY, NOW);
    expect(dear).toHaveLength(2);
    expect(dear[0]).toContain("US$160, over the US$150 budget");
    expect(pipelineWarnings([], [run(), run(), run()], TODAY, NOW)).toEqual([expect.stringContaining("found nothing")]);
    expect(pipelineWarnings([lead({ stage: "assessment", outcome: "park", recordedOn: TODAY })], [run(), run(), run()], TODAY, NOW)).toEqual([]);
    expect(pipelineWarnings(many(20, "NYSE"), [], TODAY, NOW)).toEqual([expect.stringContaining("0% of companies screened")]);
    expect(pipelineWarnings([lead({ stage: "assessment", outcome: "advance" })], [run({ kind: "deep", costUsd: toDecimal("40") }), run({ kind: "deep", costUsd: toDecimal("20") })], TODAY, NOW)).toEqual([expect.stringContaining("about US$60 over the last month")]);
    expect(pipelineWarnings([], Array.from({ length: 4 }, () => run({ kind: "deep", costUsd: null, tokens: null })), TODAY, NOW)).toEqual([expect.stringContaining("no cost on record")]);
  });
  it("goes through unread ASX companies, others each day, without skipping any", () => {
    const listed = Array.from({ length: 30 }, (_, i) => ({ ticker: `A${String(i).padStart(2, "0")}`, name: `Example ${i} Ltd` }));
    const seen = new Map([["ASX:A00", 1]]);
    const days = Array.from({ length: 2 }, (_, i) => asxToSweep(listed, seen, plainDate(`2027-02-0${i + 1}`), 10));
    expect(days[0]).toHaveLength(10);
    expect(new Set(days.flat().map((s) => s.ticker)).size).toBe(20);
    expect(days.flat().some((s) => s.ticker === "A00")).toBe(false);
    expect(asxToSweep(listed.slice(0, 5), seen, TODAY, 10)).toHaveLength(4);
  });
  it("leaves out bonds, funds and lines that are not ordinary shares", () => {
    const names = { REA: "Example Mining Ltd", RFX: "Example Farm Funds Group", LN9: "Example Series 2024-1 Trust", CIX: "Example Credit Income Trust", FNX: "Example Value Fund Limited", MADDA: "Ordinary Fully Paid Deferred Settlement", MADH: "Example Notes Ltd" };
    expect(asxCompanies(Object.entries(names).map(([ticker, name]) => ({ ticker, name }))).map((s) => s.ticker)).toEqual(["REA", "RFX"]);
  });
});
