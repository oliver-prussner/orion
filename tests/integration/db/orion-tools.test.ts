import type { PGlite } from "@electric-sql/pglite";
import { timelineRepository } from "@/core/db/repositories/timeline";
import { beforeAll, describe, expect, it } from "vitest";
import { ORION_TOOLS, runTool, type OrionTool, type ToolContext } from "@/core/ai/tools";
import { auditLogRepository } from "@/core/db/repositories/audit-log";
import { connectorRepository } from "@/core/db/repositories/connector";
import { claimHomePath, evidenceChecksRepository } from "@/core/db/repositories/evidence-checks";
import { eventsRepository } from "@/core/db/repositories/events";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { computeScore, OPPORTUNITY_CURRENT, OPPORTUNITY_V1, opportunityVerdict, plainDate, QUALITY_STANDARD_V1, scoreMovers, toDecimal, type InputEvidence, type ScoreInputs } from "@/core/finance";
import { relationshipsRepository } from "@/core/db/repositories/relationships";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { statementDraftsRepository } from "@/core/db/repositories/statement-drafts";
import { financialStatementsRepository } from "@/core/db/repositories/financial-statements";
import { bearCasesRepository } from "@/core/db/repositories/bear-cases";
import { valuationDraftsRepository } from "@/core/db/repositories/valuation-drafts";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { exampleBearCaseFile } from "@/core/research/fixtures/example-bear-case";
import { exampleResearchFile } from "@/core/research/fixtures/example-report";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { exampleStatementsFile } from "@/core/statements/fixtures/example-statements";
import { eq } from "drizzle-orm";
import { auditLog, valuationDrafts } from "@/core/db/schema";
import { createTestDatabase, createUser } from "./test-database";

const ALICE = "00000000-0000-4000-8000-00000000000a";
const BOB = "00000000-0000-4000-8000-00000000000b";

let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];

const tool = (name: string): OrionTool => {
  const found = ORION_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
};
const ctx = (userId: string): ToolContext => ({ db, userId, origin: "https://orion.example", now: new Date("2026-12-19T01:00:00Z") });
const call = (userId: string, name: string, input: unknown = {}) => runTool(tool(name), ctx(userId), input);

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice@example.com");
  await createUser(client, BOB, "bob@example.com");
});

describe("Orion connector tools", () => {
  it("names every tool once and marks only the draft saves as writes", () => {
    const names = ORION_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(ORION_TOOLS.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(["save_signal_review", "save_research_draft", "save_statements", "save_claim_checks", "save_bear_case", "save_valuation_draft", "save_score_draft", "save_link_drafts", "save_thesis_draft", "save_news_check", "save_company_news", "save_management_promises", "suggest_company", "save_first_looks", "withdraw_first_look", "save_us_peer_comparison", "save_sectors", "withdraw_draft", "save_leads", "save_research_run"]);
  });

  it("keeps only the newest valuation draft, and lets the proposer take it back (D-129)", async () => {
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "EGW", name: "Example Withdrawn", type: "stock", currency: "AUD" }, ALICE, "test");
    const save = async () => ((await call(ALICE, "save_valuation_draft", { security: "EGW", inputs: exampleValuationInputs })) as { result: { draftId: string } }).result.draftId;
    const first = await save();
    const second = await save();
    const drafts = valuationDraftsRepository(db, ALICE);
    expect((await drafts.pending(security.id)).map((d) => d.id)).toEqual([second]);
    expect(await drafts.get(first)).toMatchObject({ status: "discarded" });
    const take = (userId: string, draftId: string, kind = "valuation") => call(userId, "withdraw_draft", { kind, draftId, reason: "Made-up mistake." });
    for (const refused of [take(BOB, second), take(ALICE, first), take(ALICE, second, "score")]) expect(await refused).toMatchObject({ ok: false, message: expect.stringContaining("No such draft is waiting") });
    expect(await take(ALICE, second)).toMatchObject({ ok: true, result: { withdrawn: second } });
    expect(await drafts.pending(security.id)).toEqual([]);
    const log = await db.select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.entityId, second));
    expect(log.map((l) => l.after)).toContainEqual({ status: "discarded", withdrawnByProposer: "Made-up mistake." });
  });

  it("hides older drafts stored before newer ones replaced them, also once the newest is decided (D-129)", async () => {
    const security = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "EGO", name: "Example Older", type: "stock", currency: "AUD" }, ALICE, "test");
    const row = (day: string) => ({ userId: ALICE, securityId: security.id, inputs: exampleValuationInputs, source: "Claude via the Orion connector", createdAt: new Date(`2026-12-${day}T00:00:00Z`) });
    const [older, newest] = await db.insert(valuationDrafts).values([row("20"), row("21")]).returning({ id: valuationDrafts.id });
    const drafts = valuationDraftsRepository(db, ALICE);
    expect((await drafts.pending(security.id)).map((d) => d.id)).toEqual([newest!.id]);
    expect(await drafts.discard(newest!.id)).toBe(true);
    expect(await drafts.pending(security.id)).toEqual([]);
    expect(await drafts.get(older!.id)).toMatchObject({ status: "discarded" });
  });

  it("replaces accounts still waiting for the same years only (D-129)", async () => {
    const repo = statementDraftsRepository(db, ALICE);
    const file = (periods: string[]) => repo.create({ exchange: "ASX", code: "EGY", companyName: "Example Years", periods, body: "{}", source: "Orion connector" });
    await file(["FY2026", "FY2025"]);
    const other = await file(["FY2024", "FY2023"]);
    const newer = await file(["FY2025", "FY2026"]);
    expect((await repo.pending()).filter((d) => d.code === "EGY").map((d) => d.id).sort()).toEqual([other.id, newer.id].sort());
    // Later tests expect none waiting.
    for (const d of [other, newer]) expect(await repo.discard(d.id)).toBe(true);
  });

  it("saves a research file as a draft, then reads it back with claims and sources", async () => {
    const saved = await call(ALICE, "save_research_draft", { file: JSON.stringify(exampleResearchFile()) });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const result = saved.result as { saved: string; versionId: string; reviewAt: string };
    expect(result.saved).toBe("draft");
    expect(saved.result).toMatchObject({ nextStep: expect.stringContaining(`list_claims_to_check with versionId ${result.versionId}`) });
    expect(result.reviewAt).toBe(`https://orion.example/research/${result.versionId}`);

    const list = await call(ALICE, "list_research");
    expect(list).toMatchObject({ ok: true, result: [{ security: "ASX:EGX", versions: [{ status: "draft", versionNumber: 1 }] }] });

    const bySecurity = await call(ALICE, "get_research", { security: "egx" });
    expect(bySecurity.ok).toBe(true);
    if (!bySecurity.ok) return;
    const view = bySecurity.result as { versionId: string; status: string; sections: { claims: { category: string; source: { url: string } | null }[] }[] };
    expect(view.versionId).toBe(result.versionId);
    expect(view.status).toBe("draft");
    expect(view.sections[0]!.claims[0]).toMatchObject({ category: "company_reported", source: { url: "https://example.com/egx/annual-report-2026.pdf" } });
  });

  it("gives bear case instructions and saves a checked bear case as a draft", async () => {
    const instructions = await call(ALICE, "get_bear_case_instructions", { exchange: "ASX", code: "egx", name: "Example Graphite" });
    expect(instructions).toMatchObject({ ok: true, result: { instructions: expect.stringContaining("Make the case against owning Example Graphite (ASX: EGX). The bear case date is 2026-12-19.") } });

    const refused = await call(ALICE, "save_bear_case", { file: '{"format":"nope"}' });
    expect(refused.ok).toBe(false);
    const elsewhere = exampleBearCaseFile();
    elsewhere.security.code = "NOPE";
    expect(await call(ALICE, "save_bear_case", { file: JSON.stringify(elsewhere) })).toMatchObject({ ok: false, message: expect.stringContaining("ASX:NOPE is not in Orion") });

    const saved = await call(ALICE, "save_bear_case", { file: JSON.stringify(exampleBearCaseFile()) });
    expect(saved).toMatchObject({ ok: true, result: { saved: "draft", security: "ASX:EGX", versionNumber: 1, verdict: "moderate", nextStep: expect.stringContaining("list_claims_to_check with bearCaseId") } });
    if (!saved.ok) return;
    const { bearCaseId, reviewAt } = saved.result as { bearCaseId: string; reviewAt: string };
    expect(reviewAt).toBe(`https://orion.example/research/bear-case/${bearCaseId}`);
    expect((await bearCasesRepository(db, ALICE).get(bearCaseId))?.bearCase.status).toBe("draft");
    expect(await bearCasesRepository(db, BOB).get(bearCaseId)).toBeNull();
  });

  it("runs a what-if on a saved valuation without saving anything", async () => {
    const egx = (await securityMasterRepository(db).findActive("ASX", ["EGX"])).get("EGX")!;
    await valuationsRepository(db, ALICE).saveVersion({ securityId: egx.id, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: {} });

    const outcome = await call(ALICE, "run_dcf", { security: "EGX", scenario: "base", discountRate: "0.10", price: "10" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const result = outcome.result as { valuationVersion: number; saved: { valuePerShare: Record<string, string | null> }; whatIf: { valuePerShare: Record<string, string | null>; price: { price: string } } };
    expect(result.valuationVersion).toBe(1);
    // Same assumptions, so the hand-worked base value (17.309091 per share) is unchanged.
    expect(result.whatIf.valuePerShare.base).toBe("17.3091");
    expect(result.saved.valuePerShare.base).toBe("17.3091");
    expect(result.whatIf.price.price).toBe("10");

    const higherRate = await call(ALICE, "run_dcf", { security: "EGX", scenario: "base", discountRate: "0.12" });
    if (!higherRate.ok) throw new Error(higherRate.message);
    const r = higherRate.result as typeof result;
    expect(Number(r.whatIf.valuePerShare.base)).toBeLessThan(17.3091);
    expect(r.whatIf.valuePerShare.bear).toBe(r.saved.valuePerShare.bear);

    expect(await call(ALICE, "run_dcf", { security: "EGX", exitMultiple: "8" })).toMatchObject({ ok: false, message: expect.stringContaining("uses terminal growth") });
    expect(await call(ALICE, "run_dcf", { security: "EGX" })).toMatchObject({ ok: false, message: expect.stringContaining("Change at least one assumption") });
    expect(await call(BOB, "run_dcf", { security: "EGX", discountRate: "0.12" })).toMatchObject({ ok: false, message: "ASX:EGX has no saved valuation yet." });
    expect((await valuationsRepository(db, ALICE).listVersions(egx.id)).length).toBe(1);
  });

  it("saves proposed DCF inputs as a draft that only ollie turns into a version", async () => {
    const egx = (await securityMasterRepository(db).findActive("ASX", ["EGX"])).get("EGX")!;
    const versionsBefore = (await valuationsRepository(db, ALICE).listVersions(egx.id)).length;

    const bad = structuredClone(exampleValuationInputs);
    bad.scenarios.base.discountRate = "0.01";
    expect(await call(ALICE, "save_valuation_draft", { security: "EGX", inputs: bad })).toMatchObject({ ok: false, message: expect.stringContaining("cannot be valued") });
    expect(await call(ALICE, "save_valuation_draft", { security: "EGX", inputs: { ...exampleValuationInputs, priceDate: "2099-01-01" } })).toMatchObject({ ok: false, message: expect.stringContaining("is in the future") });
    expect(await call(ALICE, "save_valuation_draft", { security: "EGX", inputs: { ...exampleValuationInputs, sharesOutstanding: "10" } })).toMatchObject({ ok: false, message: expect.stringContaining("wrong unit") });
    expect(await call(ALICE, "save_valuation_draft", { security: "EGX", inputs: { format: 1 } })).toMatchObject({ ok: false, message: "The input is not valid." });

    // Three independent passes at the odds (issue #242): Orion sets the weights to their median and returns the spread.
    const weightPasses = [
      { bear: "0.2", base: "0.5", bull: "0.3" },
      { bear: "0.25", base: "0.55", bull: "0.2" },
      { bear: "0.3", base: "0.45", bull: "0.25" },
    ];
    const withPasses = await call(ALICE, "save_valuation_draft", { security: "EGX", inputs: { ...exampleValuationInputs, weights: undefined, weightPasses } });
    expect(withPasses).toMatchObject({ ok: true, result: { probabilities: { median: { bear: "0.25", base: "0.5", bull: "0.25" }, spread: { bear: "0.1", base: "0.1", bull: "0.1" } } } });
    if (withPasses.ok) await valuationDraftsRepository(db, ALICE).discard((withPasses.result as { draftId: string }).draftId);

    const saved = await call(ALICE, "save_valuation_draft", { security: "EGX", inputs: exampleValuationInputs, notes: "Same as the hand-worked example." });
    expect(saved).toMatchObject({ ok: true, result: { saved: "draft", security: "ASX:EGX", currency: "AUD", valuePerShare: { base: "17.3091" } } });
    if (!saved.ok) return;
    const { draftId, reviewAt } = saved.result as { draftId: string; reviewAt: string };
    expect(reviewAt).toBe(`https://orion.example/valuation?security=${egx.id}&draft=${draftId}`);

    // A draft only (D-035): no new valuation version until ollie saves one.
    expect((await valuationsRepository(db, ALICE).listVersions(egx.id)).length).toBe(versionsBefore);
    const drafts = valuationDraftsRepository(db, ALICE);
    expect((await drafts.pending(egx.id)).map((d) => [d.id, d.notes, d.source])).toEqual([[draftId, "Same as the hand-worked example.", "Claude via the Orion connector"]]);
    expect(await valuationDraftsRepository(db, BOB).pending()).toEqual([]);
    expect(await valuationDraftsRepository(db, BOB).discard(draftId)).toBe(false);

    const version = await valuationsRepository(db, ALICE).saveVersion({ securityId: egx.id, asOf: plainDate("2026-12-19"), inputs: exampleValuationInputs, dataSnapshot: {}, changeSummary: "From the draft" });
    expect(await valuationDraftsRepository(db, BOB).markUsed(draftId, version.id)).toBe(false);
    expect(await drafts.markUsed(draftId, version.id)).toBe(true);
    expect(await drafts.discard(draftId)).toBe(false);
    expect(await drafts.get(draftId)).toMatchObject({ status: "used", usedVersionId: version.id });
    expect(await drafts.pending()).toEqual([]);
  });

  it("reads scores, explains one with its evidence and ranks opportunities", async () => {
    const egx = (await securityMasterRepository(db).findActive("ASX", ["EGX"])).get("EGX")!;
    const ev: InputEvidence = { asOf: plainDate("2026-08-28"), category: 2, source: "Annual report FY2026 (made-up)", period: "FY2026" };
    const metric = (value: string) => ({ kind: "metric" as const, value: toDecimal(value), evidence: ev });
    const qualityInputs: ScoreInputs = { roic_5y: metric("0.15"), roic_stability: metric("0.03"), net_debt_to_ebitda: metric("1"), interest_cover: metric("8"), current_ratio: metric("1.6"), cash_conversion: metric("0.95"), share_growth_3y: metric("0.01"), revenue_cagr_5y: metric("0.12"), eps_cagr_5y: metric("0.1"), fcf_ps_cagr_5y: metric("0.1") };
    const asOf = plainDate("2026-12-19");
    const quality = computeScore(QUALITY_STANDARD_V1, qualityInputs, asOf);
    const oppInputs: ScoreInputs = { excess_return_3y: metric("-0.02"), upside_to_downside: metric("1.5"), bear_loss: metric("0.3"), growth_gap: metric("0"), claims_checked: metric("0.5") };
    const opp = computeScore(OPPORTUNITY_CURRENT, oppInputs, asOf);
    const verdict = opportunityVerdict(opp, quality, { belowRequiredReturn: true, hasBearCase: false, killCriterionBroken: false, policyBreach: false, seriousRedFlags: false, qualityGrade: quality.grade, newsSinceValuation: null, oldPriceFrom: null });
    const repo = scoreRunsRepository(db, ALICE);
    const qRun = await repo.record({ securityId: egx.id, result: quality, inputs: qualityInputs, trigger: "user" });
    await repo.record({ securityId: egx.id, result: opp, inputs: oppInputs, verdict, trigger: "user" });

    const one = await call(ALICE, "get_scores", { security: "EGX" });
    expect(one).toMatchObject({ ok: true, result: { security: "ASX:EGX", quality: { runId: qRun.id, grade: quality.grade, range: { low: quality.low.toString() } }, opportunity: { verdict: { action: verdict.action } } } });
    const all = await call(ALICE, "get_scores");
    expect(all).toMatchObject({ ok: true, result: { companies: [{ security: "ASX:EGX", link: `https://orion.example/research/security/${egx.id}?show=scores#scores` }] } });
    expect(await call(BOB, "get_scores")).toMatchObject({ ok: true, result: { companies: [] } });

    const explained = await call(ALICE, "explain_score", { security: "EGX" });
    expect(explained.ok).toBe(true);
    if (!explained.ok) return;
    const e = explained.result as { pillars: { subFactors: { key: string; input: { source: string; category: number } | null }[] }[]; whatWouldMoveIt: { subFactor: string; ifItWentTo10: string }[] };
    const roic = e.pillars.flatMap((p) => p.subFactors).find((f) => f.key === "roic_5y")!;
    expect(roic.input).toMatchObject({ source: "Annual report FY2026 (made-up)", category: 2 });
    // Same movers as the finance library computes on the original result.
    const expected = scoreMovers(quality, 3);
    expect(e.whatWouldMoveIt.map((m) => [m.subFactor, m.ifItWentTo10])).toEqual(expected.map((m) => [m.label, `+${m.up.toString()} points`]));
    expect(await call(BOB, "explain_score", { runId: qRun.id })).toMatchObject({ ok: false, message: "That score run was not found." });

    // What the score lacks, who can fill it, and the judgements a new proposal must repeat.
    await call(ALICE, "save_score_draft", { security: "EGX", kind: "quality", templateId: "quality-standard", judgements: [{ key: "governance", score: 5, reason: "Made-up." }] });
    const lacks = (await call(ALICE, "list_missing_evidence", { security: "EGX" })) as unknown as { ok: true; result: { doNext: { fill: { key: string }[]; extend: { quality: unknown } }; companies: { quality: { missing: { key: string; who: string }[] } }[] } };
    const missing = new Map(lacks.result.companies[0]!.quality.missing.map((m) => [m.key, m.who]));
    expect(missing.has("roic_5y")).toBe(false);
    expect(missing.get("governance")).toMatch(/^ollie/);
    expect(missing.get("cyclicality")).toMatch(/^claude/);
    expect(lacks.result.doNext.fill.map((f) => f.key)).not.toContain("governance");
    expect(lacks.result.doNext.extend.quality).toMatchObject({ templateId: "quality-standard", judgements: [{ key: "governance", score: 5, reason: "Made-up." }] });
    expect(await call(BOB, "list_missing_evidence")).toMatchObject({ ok: true, result: { doNext: null, companies: [] } });

    const ranked = await call(ALICE, "list_opportunities");
    expect(ranked).toMatchObject({ ok: true, result: { opportunities: [{ security: "ASX:EGX", verdict: verdict.action, reasons: [...verdict.reasons] }] } });
    // The pick price goes with the current opportunity score, never with a quality score.
    expect(ranked).toMatchObject({ result: { opportunities: [{ pickPrice: expect.stringMatching(/pick|Not known/) }] } });
    expect(await call(ALICE, "explain_score", { security: "EGX", kind: "opportunity" })).toMatchObject({ ok: true, result: { pickPrice: expect.any(String) } });
    expect(explained.result).not.toHaveProperty("pickPrice");
    expect(explained.result).not.toHaveProperty("draft");

    // With only a draft waiting, the draft is explained and called one.
    expect(await call(BOB, "explain_score", { security: "EGX" })).toMatchObject({ ok: false, message: "ASX:EGX has no quality score yet, and no draft of one." });
    await call(BOB, "save_score_draft", { security: "EGX", kind: "quality", templateId: "quality-standard", judgements: [{ key: "governance", score: 5, reason: "Made-up." }] });
    const drafted = await call(BOB, "explain_score", { security: "EGX" });
    expect(drafted).toMatchObject({ ok: true, result: { security: "ASX:EGX", draft: expect.stringContaining("draft score"), pillars: expect.any(Array) } });
    const other = verdict.action === "buy_candidate" ? "not_now" : "buy_candidate";
    expect(await call(ALICE, "list_opportunities", { action: other })).toMatchObject({ ok: true, result: { opportunities: [] } });
  });

  it("leaves factors the template has since dropped out of what a new proposal repeats", async () => {
    const { ids } = await securityMasterRepository(db).addListings("ASX", "AUD", [{ ticker: "OLD", name: "Old Score Ltd (made-up)" }]);
    const evidence: InputEvidence = { asOf: plainDate("2026-12-19"), category: 7, source: "Made-up" };
    const inputs: ScoreInputs = {
      price_to_bear: { kind: "metric", value: toDecimal("1.4"), evidence },
      catalyst_strength: { kind: "rubric", score: 5, reason: "Made-up.", evidence },
    };
    const result = computeScore(OPPORTUNITY_V1, inputs, plainDate("2026-12-19"));
    const verdict = opportunityVerdict(result, null, { belowRequiredReturn: false, hasBearCase: false, killCriterionBroken: false, policyBreach: false, seriousRedFlags: false, qualityGrade: null, newsSinceValuation: null, oldPriceFrom: null });
    await scoreRunsRepository(db, ALICE).record({ securityId: ids.get("OLD")!, result, inputs, verdict, trigger: "user" });
    const lacks = (await call(ALICE, "list_missing_evidence", { security: "OLD" })) as unknown as { ok: true; result: { doNext: { extend: { opportunity: { templateId: string; judgements: { key: string; score: number; reason: string }[]; metrics: unknown[] } } } } };
    const { templateId, judgements, metrics } = lacks.result.doNext.extend.opportunity;
    expect([judgements.map((j) => j.key), metrics]).toEqual([["catalyst_strength"], []]);
    expect(await call(ALICE, "save_score_draft", { security: "OLD", kind: "opportunity", templateId, judgements, metrics })).toMatchObject({ ok: true });
  });

  it("keeps what was looked for and not found from one proposal to the next (D-141)", async () => {
    await securityMasterRepository(db).addListings("ASX", "AUD", [{ ticker: "NFD", name: "Not Found Ltd (made-up)" }]);
    const save = (extra: object) => call(ALICE, "save_score_draft", { security: "NFD", kind: "quality", templateId: "quality-standard", judgements: [{ key: "governance", score: 5, reason: "Made-up." }], ...extra });
    const who = async () => {
      const r = (await call(ALICE, "list_missing_evidence", { security: "NFD" })) as unknown as { result: { companies: { quality: { forClaudeToFill: number; missing: { key: string; who: string; why: string }[] } }[] } };
      const { missing, forClaudeToFill } = r.result.companies[0]!.quality;
      return { count: forClaudeToFill, share: missing.find((m) => m.key === "market_share")! };
    };
    await save({});
    const before = await who();
    expect(before.share.who).toMatch(/^claude: look it up/);

    expect(await save({ notFound: [{ key: "market_share", reason: "No share figure in the made-up report." }] })).toMatchObject({ ok: true, result: { notFound: ["market_share"] } });
    const after = await who();
    expect(after.share).toMatchObject({ who: "nobody: Claude looked and found no source to cite", why: expect.stringContaining("No share figure in the made-up report.") });
    expect(after.count).toBe(before.count - 1);

    // A later proposal keeps it without repeating it, and finding the figure ends it.
    expect(await save({ notFound: [{ key: "industry_growth", reason: "Made-up." }] })).toMatchObject({ ok: true, result: { notFound: ["market_share", "industry_growth"] } });
    expect(await save({ judgements: [{ key: "market_share", score: 5, reason: "Made-up." }] })).toMatchObject({ ok: true, result: { notFound: ["industry_growth"] } });

    expect(await save({ notFound: [{ key: "governance", reason: "Made-up." }] })).toMatchObject({ ok: false });
    expect(await save({ notFound: [{ key: "nonsense", reason: "Made-up." }] })).toMatchObject({ ok: false, problems: [expect.stringContaining("not a sub-factor")] });
    expect(await call(ALICE, "save_score_draft", { security: "NFD", kind: "opportunity", templateId: "opportunity", notFound: [{ key: "bear_loss", reason: "Made-up." }] })).toMatchObject({ ok: false, problems: [expect.stringContaining("Orion works this out itself")] });
    // Another user's search is not theirs.
    await call(BOB, "save_score_draft", { security: "NFD", kind: "quality", templateId: "quality-standard", judgements: [{ key: "governance", score: 5, reason: "Made-up." }] });
    expect(await call(BOB, "list_missing_evidence", { security: "NFD" })).toMatchObject({ ok: true, result: { companies: [{ quality: { missing: expect.arrayContaining([expect.objectContaining({ key: "market_share", who: expect.stringMatching(/^claude/) })]) } }] } });
  });

  it("lists claims to check and saves Claude's verdicts as drafts (issue #238)", async () => {
    const listed = await call(ALICE, "list_claims_to_check", { security: "egx" });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const first = listed.result as { versionId: string; waiting: number; claims: { claimId: string; source: { url: string } }[] };
    expect(first.waiting).toBeGreaterThan(0);
    const target = first.claims[0]!;

    const refused = await call(ALICE, "save_claim_checks", { checks: [{ claimId: target.claimId, verdict: "supported", sourceReadOn: "2026-12-19" }] });
    expect(refused).toMatchObject({ ok: false, problems: [expect.stringContaining("quote the passage")] });
    const future = await call(ALICE, "save_claim_checks", { checks: [{ claimId: target.claimId, verdict: "not_found", sourceReadOn: "2027-01-01" }] });
    expect(future).toMatchObject({ ok: false, problems: [expect.stringContaining("after today")] });

    // Bob cannot check Alice's claims: nothing is saved for him.
    const bob = await call(BOB, "save_claim_checks", { checks: [{ claimId: target.claimId, verdict: "not_found", sourceReadOn: "2026-12-19" }] });
    expect(bob).toMatchObject({ ok: true, result: { count: 0, unknownClaims: [target.claimId] } });

    const saved = await call(ALICE, "save_claim_checks", { checks: [{ claimId: target.claimId, verdict: "supported", excerpt: "Revenue $123.4m", sourceReadOn: "2026-12-19" }] });
    expect(saved).toMatchObject({ ok: true, result: { saved: "draft", count: 1, verdicts: { supported: 1, contradicted: 0, not_found: 0 } } });
    const after = await call(ALICE, "list_claims_to_check", { versionId: first.versionId });
    expect(after).toMatchObject({ ok: true, result: { waiting: first.waiting - 1 } });
    // A draft only: no claim review exists until ollie accepts it.
    const reviews = await client.query("select * from claim_reviews where claim_id = $1", [target.claimId]);
    expect(reviews.rows).toHaveLength(0);
  });

  it("finds every unchecked claim, drafts and bear cases included, and checks a bear case (D-094)", async () => {
    type Report = { security: string; what: string; versionId?: string; bearCaseId?: string; unchecked: number };
    const overview = async (user: string) => {
      const r = await call(user, "list_claims_to_check");
      if (!r.ok) throw new Error(r.message);
      return r.result as { unchecked: number; reports: Report[]; nextStep: string };
    };
    const before = await overview(ALICE);
    expect(before.reports.map((r) => r.what)).toEqual(expect.arrayContaining(["research version 1, draft", "bear case version 1, draft"]));
    expect(before.unchecked).toBe(before.reports.reduce((n, r) => n + r.unchecked, 0));
    expect(await overview(BOB)).toMatchObject({ unchecked: 0, reports: [], nextStep: "Every sourced claim has been checked." });

    const bearCaseId = before.reports.find((r) => r.bearCaseId)!.bearCaseId!;
    expect(await call(BOB, "list_claims_to_check", { bearCaseId })).toMatchObject({ ok: false, message: "That bear case was not found." });
    const listed = await call(ALICE, "list_claims_to_check", { bearCaseId });
    expect(listed).toMatchObject({ ok: true, result: { security: "ASX:EGX", bearCaseId, link: `https://orion.example/research/bear-case/${bearCaseId}` } });
    if (!listed.ok) return;
    const { claims } = listed.result as { claims: { claimId: string; ref: string }[] };
    await call(ALICE, "save_claim_checks", { checks: claims.map((c) => ({ claimId: c.claimId, verdict: "supported", excerpt: "Made-up passage", sourceReadOn: "2026-12-19" })) });

    const after = await overview(ALICE);
    expect(after.unchecked).toBe(before.unchecked - claims.length);
    expect(after.reports.some((r) => r.bearCaseId)).toBe(false);
    // ollie sees the bear case's checks with the others, linked to the bear case.
    const repo = evidenceChecksRepository(db, ALICE);
    const waiting = (await repo.waitingClaimChecks()).filter((w) => w.kind === "bear_case");
    expect(waiting.map((w) => [w.ref, claimHomePath(w)])).toEqual(claims.map((c) => [c.ref, `/research/bear-case/${bearCaseId}`]));
    // A check ollie dismissed does not bring its claim back into the sweep.
    await repo.dismissClaimCheck(waiting[0]!.checkId);
    expect((await overview(ALICE)).unchecked).toBe(after.unchecked);
    // A newer draft replaces the older one: only the newer is listed.
    const second = exampleBearCaseFile();
    second.summary = "A second made-up bear case.";
    await call(ALICE, "save_bear_case", { file: JSON.stringify(second) });
    const third = { ...second, summary: "A third made-up bear case." };
    await call(ALICE, "save_bear_case", { file: JSON.stringify(third) });
    expect((await overview(ALICE)).reports.filter((r) => r.bearCaseId).map((r) => r.what)).toEqual(["bear case version 3, draft"]);
  });

  it("gives statements instructions and saves a checked statements file", async () => {
    const instructions = await call(ALICE, "get_statements_instructions", { exchange: "ASX", code: "zzx", name: "Example Ltd" });
    expect(instructions).toMatchObject({ ok: true, result: { instructions: expect.stringContaining("Example Ltd (ASX:ZZX)") } });

    const bad = exampleStatementsFile();
    bad.periods[0]!.balanceSheet.find((l) => l.code === "total_assets")!.value = "1";
    const refused = await call(ALICE, "save_statements", { file: JSON.stringify(bad) });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.problems).toEqual(expect.arrayContaining([expect.stringContaining("FY2026 balance sheet")]));

    const saved = await call(ALICE, "save_statements", { file: JSON.stringify(exampleStatementsFile()) });
    expect(saved).toMatchObject({ ok: true, result: { saved: "draft", company: "ASX:ZZX", periods: ["FY2026", "FY2025"], warnings: [], reviewAt: "https://orion.example/research/statements#drafts" } });

    // A draft only (T14, D-035): no figures, no new listing, until ollie imports it.
    const stored = await client.query<{ n: number }>("select count(*)::int as n from financial_reports");
    expect(stored.rows[0]!.n).toBe(0);
    expect((await securityMasterRepository(db).findActive("ASX", ["ZZX"])).size).toBe(0);
    const drafts = await statementDraftsRepository(db, ALICE).pending();
    expect(drafts.map((d) => [d.code, d.periods, d.source])).toEqual([["ZZX", ["FY2026", "FY2025"], "Orion connector"]]);
    expect(await statementDraftsRepository(db, BOB).pending()).toEqual([]);
  });

  it("lists which researched companies have stored accounts, and what to do about the rest", async () => {
    const before = await call(ALICE, "list_statement_coverage");
    expect(before).toMatchObject({ ok: true, result: { withStatements: 0, link: "https://orion.example/research/statements" } });
    if (!before.ok) return;
    const egx = (before.result as { companies: { security: string; stored: unknown; next: string | null }[] }).companies.find((c) => c.security === "ASX:EGX");
    expect(egx).toMatchObject({ stored: null, next: expect.stringContaining("get_statements_instructions") });

    const security = (await securityMasterRepository(db).findActive("ASX", ["EGX"])).get("EGX")!;
    await financialStatementsRepository(db).upsert(
      security.id,
      [
        {
          type: "income",
          fiscalPeriod: "FY2026",
          periodStart: plainDate("2025-07-01"),
          periodEnd: plainDate("2026-06-30"),
          periodLength: "annual",
          accountingStandard: "ifrs",
          currency: "AUD",
          unit: toDecimal(1_000_000),
          lineItems: [{ code: "revenue", label: "Revenue", value: toDecimal("12.5") }],
        },
      ],
      { provider: "company-report", licence: "personal", retrievedAt: new Date("2026-12-19T00:00:00Z") },
    );
    const after = await call(ALICE, "list_statement_coverage");
    if (!after.ok) throw new Error("coverage failed");
    const stored = (after.result as { companies: { security: string; stored: unknown; next: string | null }[] }).companies.find((c) => c.security === "ASX:EGX");
    expect(stored).toEqual(expect.objectContaining({ stored: { providers: ["company-report"], years: 1, latestYearEnd: "2026-06-30" }, next: null }));
    // Only revenue is stored, so the figures behind the score say which line they need.
    expect((stored as { notMeasured?: unknown }).notMeasured).toEqual(expect.arrayContaining([{ figure: "Operating (EBIT) margin", reason: "Operating income not reported for FY2026." }]));
    expect(await call(BOB, "list_statement_coverage")).toMatchObject({ ok: true, result: { companies: [], total: 0 } });
  });

  it("reads a company's links with their sources and related companies", async () => {
    await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "ZZX", name: "Example Ltd", type: "stock", currency: "AUD" }, ALICE, "test");
    const found = await securityMasterRepository(db).findActive("ASX", ["ZZX", "EGX"]);
    const id = (ticker: string) => found.get(ticker)!.id;
    const repo = relationshipsRepository(db, ALICE);
    const graphite = await repo.ensureEntity({ kind: "commodity", name: "Graphite" });
    await repo.add({ kind: "exposed_to", from: { securityId: id("EGX") }, to: { entityId: graphite.id }, category: "analytical_inference" });
    await repo.add({ kind: "customer_of", from: { securityId: id("ZZX") }, to: { securityId: id("EGX") }, category: "company_reported", source: { type: "news", title: "Example news", publisher: "Example", url: "https://example.com/news" } });

    const outcome = await call(ALICE, "get_relationships", { security: "EGX" });
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        security: "ASX:EGX",
        links: expect.arrayContaining([
          expect.objectContaining({ statement: "ASX:EGX has as a customer ASX:ZZX", source: expect.objectContaining({ url: "https://example.com/news" }) }),
          expect.objectContaining({ statement: "ASX:EGX is exposed to Graphite", category: "analytical_inference" }),
        ]),
        related: [{ security: "ASX:ZZX", via: "has as a customer" }],
      },
    });
  });

  it("reads the daily digest: unread act-now and review-today alerts only (D-041)", async () => {
    await client.query(
      `insert into alerts (user_id, materiality, level, title, reason, dedupe_key, created_at) values
        ($1, 'material', 'act_now', 'EGX: a thesis pillar has broken', 'Margins expand failed.', 'digest-1', '2026-12-18T12:00:00Z'),
        ($1, 'info', 'for_record', 'Portfolio summary', 'Unchanged.', 'digest-2', '2026-12-18T12:00:00Z'),
        ($2, 'material', 'act_now', 'Not Alice', 'Other user.', 'digest-3', '2026-12-18T12:00:00Z')`,
      [ALICE, BOB],
    );
    const outcome = await call(ALICE, "get_daily_digest");
    expect(outcome).toMatchObject({
      ok: true,
      result: { actNow: [expect.objectContaining({ title: "EGX: a thesis pillar has broken" })], reviewToday: [], forTheRecord: 1, headline: "1 alert to act on now." },
    });
  });

  it("gives the weekly briefing: events on watched companies, and a quiet week for someone with nothing", async () => {
    const quiet = await call(BOB, "get_weekly_briefing");
    expect(quiet).toMatchObject({ ok: true, result: { headlines: ["A quiet week: no failed reasons, big news, big moves or reviews due."], link: expect.stringMatching(/\/briefing$/) } });

    const sec = await securityMasterRepository(db).ensure({ exchangeCode: "ASX", ticker: "BRF", name: "BRIEFING EXAMPLE LTD", type: "stock", currency: "AUD" }, ALICE, "test");
    const lists = watchlistsRepository(db, ALICE);
    const list = await lists.createWatchlist({ name: "Briefing" });
    await lists.addItem({ watchlistId: list.id, securityId: sec.id });
    const result = await call(ALICE, "get_weekly_briefing");
    if (!result.ok) throw new Error("briefing failed");
    const day = (result.result as { to: string }).to;
    await eventsRepository(db, ALICE).addManual({ securityIds: [sec.id], kind: "announcement", category: "results", occurredOn: plainDate(day), title: "Quarterly report", materiality: "material", sourceDescription: "Exchange announcements page" });
    const again = await call(ALICE, "get_weekly_briefing");
    expect(again).toMatchObject({ ok: true, result: { events: [expect.objectContaining({ codes: "BRF", title: "Quarterly report", material: true, touchesThesis: false })] } });
    // Never marked as read: the new announcement counts as new, on the briefing and on the company's timeline.
    expect(again).toMatchObject({ ok: true, result: { sinceLastLooked: [expect.objectContaining({ code: "BRF", total: 1, counts: "1 fact", seenOn: null })] } });
    expect(await call(ALICE, "get_what_changed", { security: "BRF" })).toMatchObject({
      ok: true,
      result: { security: "ASX:BRF", newCount: 1, items: [expect.objectContaining({ kind: "event", title: "Quarterly report", label: "fact", source: "Exchange announcements page", important: true, new: true })] },
    });
    await timelineRepository(db, ALICE).markSeen(sec.id, new Date(Date.now() + 1000));
    const read = await call(ALICE, "get_weekly_briefing");
    expect(read).toMatchObject({ ok: true, result: { sinceLastLooked: [] } });
  });

  it("gives each cited publisher's track record", async () => {
    expect(await call(BOB, "get_source_track_record")).toMatchObject({ ok: true, result: { publishers: [] } });
    const result = await call(ALICE, "get_source_track_record");
    expect(result).toMatchObject({ ok: true, result: { link: expect.stringContaining("/research/sources") } });
    // Nobody has a result or a check yet, so they are only counted.
    const { publishers, notJudgedYet } = (result as { result: { publishers: unknown[]; notJudgedYet: { publishers: number; mostCited: string[] } } }).result;
    expect(publishers).toEqual([]);
    expect(notJudgedYet.publishers).toBeGreaterThan(0);
    expect(notJudgedYet.mostCited.length).toBeGreaterThan(0);
  });

  it("lists watched companies whose valuation predates new results as needing re-research", async () => {
    expect(await call(BOB, "list_research_to_refresh")).toMatchObject({ ok: true, result: { count: 0, items: [] } });
    // BRF (watched, from the briefing test) has a results event on 2026-12-19; a valuation from before it is out of date.
    const brf = (await securityMasterRepository(db).findActive("ASX", ["BRF"])).get("BRF")!;
    await valuationsRepository(db, ALICE).saveVersion({ securityId: brf.id, asOf: plainDate("2026-12-01"), inputs: exampleValuationInputs, dataSnapshot: {} });
    const outcome = await call(ALICE, "list_research_to_refresh");
    expect(outcome).toMatchObject({
      ok: true,
      result: {
        count: 1,
        items: [
          expect.objectContaining({
            code: "BRF",
            watched: true,
            stale: [{ what: "valuation", doneOn: "2026-12-01" }],
            triggers: [expect.objectContaining({ kind: "results", text: "Quarterly report" })],
            reason: "valuation done before new results",
            link: `https://orion.example/research/security/${brf.id}`,
          }),
        ],
        link: "https://orion.example/research#needs-re-research",
      },
    });
    // The daily digest lists it too.
    expect(await call(ALICE, "get_daily_digest")).toMatchObject({ ok: true, result: { needsReResearch: [expect.objectContaining({ code: "BRF" })] } });
  });

  it("lists watchlists with scores and the buy-below price from the latest valuation", async () => {
    // BRF is watched and valued (tests above); no price or score is stored, so those say so.
    const outcome = await call(ALICE, "list_watchlists");
    const item = (outcome as { ok: true; result: { items: { security: string; buyBelow: unknown; qualityScore: unknown; opportunityScore: unknown; lastClose: unknown }[] }[] }).result
      .flatMap((l) => l.items)
      .find((i) => i.security === "ASX:BRF")!;
    expect(item).toMatchObject({ lastClose: null, qualityScore: null, opportunityScore: null, buyBelow: { currency: "AUD", atOrBelow: null } });
    expect((item.buyBelow as { price: string }).price).toMatch(/^\d+\.\d{2}$/);
  });

  it("refuses a file that does not pass the research checks, saving nothing", async () => {
    const outcome = await call(ALICE, "save_research_draft", { file: '{"format":"nope"}' });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.problems.length).toBeGreaterThan(0);
  });

  it("keeps each user's data to themselves", async () => {
    const alice = await call(ALICE, "list_research");
    if (!alice.ok) throw new Error("expected research");
    const versionId = (alice.result as { versions: { versionId: string }[] }[])[0]!.versions[0]!.versionId;
    expect(await call(BOB, "list_research")).toEqual({ ok: true, result: [] });
    expect(await call(BOB, "get_research", { versionId })).toEqual({ ok: false, message: "That research version was not found.", problems: [] });
  });

  it("explains unknown securities and invalid input instead of failing", async () => {
    expect(await call(ALICE, "get_journal", { security: "ASX:NOPE" })).toMatchObject({ ok: false, message: expect.stringContaining("ASX:NOPE is not in Orion") });
    expect(await call(ALICE, "get_journal", { security: "BSE:VOD" })).toMatchObject({ ok: false, message: expect.stringContaining("Unknown exchange") });
    expect(await call(ALICE, "search_securities", { query: "" })).toMatchObject({ ok: false, message: "The input is not valid." });
  });

  it("returns an empty portfolio, search results and research instructions", async () => {
    expect(await call(ALICE, "get_portfolio")).toEqual({ ok: true, result: { asOf: "2026-12-19", accounts: [] } });
    expect(await call(ALICE, "search_securities", { query: "EGX" })).toMatchObject({ ok: true, result: [{ code: "ASX:EGX" }] });
    const instructions = await call(ALICE, "get_research_instructions", { exchange: "ASX", code: "egx", name: "Example Gold" });
    expect(instructions.ok).toBe(true);
    if (instructions.ok) expect((instructions.result as { instructions: string }).instructions).toContain("Research Example Gold (ASX: EGX). The research date is 2026-12-19.");
  });

  it("records connector approvals in the user's audit log", async () => {
    await connectorRepository(db, ALICE).recordConsent({ authorizationId: "auth_123", approved: true, clientName: "Claude" });
    const page = await auditLogRepository(db, ALICE).page({ entityType: "connector_grants", page: 1, pageSize: 10 });
    expect(page.entries).toMatchObject([{ actor: "user", action: "create", entityId: "auth_123", after: { approved: true, client: "Claude" } }]);
  });
  it("explains the score templates and saves proposed judgements as a draft, never a score", async () => {
    const help = await call(ALICE, "get_score_instructions", { kind: "quality" });
    expect(help).toMatchObject({ ok: true, result: { kind: "quality", templates: expect.arrayContaining([expect.objectContaining({ templateId: "quality-standard" })]) } });
    const runs = async () => (await client.query("select id from score_runs")).rows.length;
    const before = await runs();
    const saved = await call(ALICE, "save_score_draft", {
      security: "EGX",
      kind: "quality",
      templateId: "quality-standard",
      judgements: [{ key: "pricing_power", score: 7.5, reason: "Raised prices without losing volume (made-up)." }],
      metrics: [{ key: "industry_growth", value: "0.04", source: "Made-up industry report", category: 5 }],
    });
    expect(saved).toMatchObject({ ok: true, result: { saved: "draft", security: "ASX:EGX", given: { judgements: 1, metrics: 1 } } });
    expect(await runs()).toBe(before);
    const refused = await call(ALICE, "save_score_draft", { security: "EGX", kind: "quality", templateId: "quality-standard", metrics: [{ key: "roic_5y", value: "0.2", source: "x", category: 2 }] });
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("Orion works this out itself") });
    const twice = await call(ALICE, "save_score_draft", {
      security: "EGX",
      kind: "quality",
      templateId: "quality-standard",
      judgements: [
        { key: "pricing_power", score: 5, reason: "a" },
        { key: "pricing_power", score: 7.5, reason: "b" },
      ],
    });
    expect(twice).toMatchObject({ ok: false, message: "Give each factor once: pricing_power." });
  });

  it("records a sector only where there is none, and only for the user", async () => {
    const row = () => client.query("select ss.user_id, ss.sector, ss.source from security_sectors ss join securities s on s.id = ss.security_id where s.ticker = 'EGX'").then((r) => r.rows);
    await client.query("delete from security_sectors where security_id in (select id from securities where ticker = 'EGX')");
    const first = await call(ALICE, "save_sectors", { items: [{ security: "EGX", sector: "Materials" }] });
    expect(first).toMatchObject({ ok: true, result: { recorded: [{ security: "ASX:EGX", sector: "Materials" }], leftAsTheyWere: [] } });
    expect(await row()).toEqual([{ user_id: ALICE, sector: "Materials", source: "Claude via the Orion connector" }]);
    const again = await call(ALICE, "save_sectors", { items: [{ security: "EGX", sector: "Energy" }] });
    expect(again).toMatchObject({ ok: true, result: { recorded: [], leftAsTheyWere: [{ security: "ASX:EGX", sector: "Materials" }] } });
    expect(await row()).toHaveLength(1);
    expect(await call(ALICE, "save_sectors", { items: [{ security: "EGX", sector: "Software" }] })).toMatchObject({ ok: false });
  });

  it("saves proposed links as drafts, refuses a code Orion does not have, and records nothing until accepted", async () => {
    await client.query(`insert into securities (exchange_id, ticker, name, type, currency) select id, 'EGL', 'Example Lithium Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX'`);
    const links = async () => (await client.query("select id from relationships")).rows.length;
    const before = await links();
    const source = { url: "https://example.com/egx/annual-report-2026.pdf", title: "Annual report 2026 (made-up)", publisher: "Example Graphite" };
    const saved = await call(ALICE, "save_link_drafts", {
      security: "EGX",
      links: [
        { relation: "supplies", otherKind: "security", other: "ASX:EGL", category: "company_reported", source, note: "About a fifth of sales (made-up)." },
        { relation: "exposed-to", otherKind: "commodity", other: "Graphite", category: "analytical_inference" },
      ],
    });
    expect(saved).toMatchObject({ ok: true, result: { saved: "drafts", security: "ASX:EGX", proposed: ["ASX:EGX supplies ASX:EGL", "ASX:EGX is exposed to Graphite"], alreadyWaiting: 0 } });
    expect(await links()).toBe(before);

    const again = await call(ALICE, "save_link_drafts", { security: "EGX", links: [{ relation: "exposed-to", otherKind: "commodity", other: "graphite", category: "speculation" }] });
    expect(again).toMatchObject({ ok: true, result: { proposed: [], alreadyWaiting: 1 } });

    const unknown = await call(ALICE, "save_link_drafts", { security: "EGX", links: [{ relation: "competes", otherKind: "security", other: "ASX:ZZZ", category: "speculation" }] });
    expect(unknown).toMatchObject({ ok: false, message: expect.stringContaining("ASX:ZZZ is not in Orion") });
    const noSource = await call(ALICE, "save_link_drafts", { security: "EGX", links: [{ relation: "competes", otherKind: "private_company", other: "Example Pty Ltd", category: "company_reported" }] });
    expect(noSource).toMatchObject({ ok: false, message: expect.stringContaining("A fact needs its source") });
    const wrongKind = await call(ALICE, "save_link_drafts", { security: "EGX", links: [{ relation: "exposed-to", otherKind: "person", other: "Jane Example", category: "speculation" }] });
    expect(wrongKind).toMatchObject({ ok: false, message: expect.stringContaining("exposed to a theme") });
  });
});
