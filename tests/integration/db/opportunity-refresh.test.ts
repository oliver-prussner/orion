import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eventsRepository } from "@/core/db/repositories/events";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { pricesRepository } from "@/core/db/repositories/prices";
import { scoreDraftsRepository } from "@/core/db/repositories/score-drafts";
import { scoreRunsRepository } from "@/core/db/repositories/score-runs";
import { valuationsRepository } from "@/core/db/repositories/valuations";
import { watchlistsRepository } from "@/core/db/repositories/watchlists";
import { addDays, computeScore, OPPORTUNITY_V1, plainDate, QUALITY_STANDARD_V1, toDecimal, type PlainDate } from "@/core/finance";
import { loadPickPrice, loadWaitFor } from "@/core/research/pick-price";
import { loadNewPicks } from "@/core/research/picks";
import { judgedInputs, judgedOn, refreshOpportunityScore, refreshScores, SCORE_REFRESH_TRIGGER } from "@/core/research/opportunity-refresh";
import { loadStaleResearch } from "@/core/research/staleness-load";
import { exampleValuationInputs } from "@/core/valuation/example-inputs";
import { buildOpportunityScore, loadOpportunityFacts } from "@/core/research/opportunity-score";
import { saveScoreDraft } from "@/modules/research/services/save-score-draft";
import { createTestDatabase, createUser } from "./test-database";

// Made-up company, valuation, prices and judgements.
const ALICE = "00000000-0000-4000-8000-0000000d0721";
const BOB = "00000000-0000-4000-8000-0000000d0722";
const scoredOn = plainDate("2026-12-19");
let client: PGlite;
let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
let securityId: string;

const runs = (user = ALICE) => scoreRunsRepository(db, user);
const close = (date: PlainDate, price: string) =>
  pricesRepository(db).upsert(securityId, [{ date, open: null, high: null, low: null, close: toDecimal(price), adjustedClose: null, volume: null, currency: "AUD" as const }], { provider: "test", licence: "personal", retrievedAt: new Date("2026-12-19T00:00:00Z") });

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
  await createUser(client, ALICE, "alice-refresh@example.com");
  await createUser(client, BOB, "bob-refresh@example.com");
});

// Score runs are a permanent record, so each test gets its own company.
let n = 0;
beforeEach(async () => {
  n += 1;
  const sec = await client.query<{ id: string }>(`insert into securities (exchange_id, ticker, name, type, currency) select id, $1, 'Refresh Example Ltd (made-up)', 'stock', 'AUD' from exchanges where code = 'ASX' returning id`, [`RF${n}`]);
  securityId = sec.rows[0]!.id;
  await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: plainDate("2026-12-16"), inputs: exampleValuationInputs, dataSnapshot: { source: "test" } });
  await close(scoredOn, "15");
  const { facts, gates } = await loadOpportunityFacts(db, ALICE, securityId, scoredOn);
  const score = buildOpportunityScore({
    facts,
    judgements: { catalyst_strength: { score: 5, reason: "Results in February (made-up)." }, portfolio_fit: { score: 7.5, reason: "Fits (made-up)." } },
    metrics: {},
    gates,
    today: scoredOn,
  });
  await runs().record({ securityId, result: score.result, inputs: score.inputs, verdict: score.verdict, trigger: "user" });
});

/** A pick needs one (D-206). */
const acceptedBearCase = () =>
  client.query(
    `insert into bear_cases (user_id, security_id, version_number, status, format_version, template_version, as_of, summary, arguments, why_the_market_might_be_right, verdict, produced_by, file_sha256, published_at)
     values ($1, $2, 1, 'published', 2, 2, $3, 'Made-up.', '[]', 'Made-up.', 'moderate', 'test', $4, now())`,
    [ALICE, securityId, scoredOn, String(n).repeat(64)],
  );

describe("refreshing opportunity scores (D-073)", () => {
  it("adds nothing when nothing moved, or for someone with no score", async () => {
    expect(await refreshScores(db, ALICE, scoredOn)).toEqual({ checked: 1, updated: 0 });
    expect(await refreshScores(db, BOB, scoredOn)).toEqual({ checked: 0, updated: 0 });
    expect(await runs().history(securityId, "opportunity")).toHaveLength(1);
  });

  it("moves a score made with the older version to the current one, keeping the judgements (D-079)", async () => {
    const [current] = await runs().history(securityId, "opportunity");
    const inputs = { ...judgedInputs(current!), price_to_bear: { kind: "metric" as const, value: toDecimal("1.5"), evidence: { asOf: scoredOn, category: 7, source: "Made-up" } } };
    const old = computeScore(OPPORTUNITY_V1, inputs, scoredOn);
    await runs().record({ securityId, result: old, inputs, verdict: { score: old.total, capped: false, action: "not_now", reasons: [] }, trigger: "user" });
    const run = await refreshOpportunityScore(db, ALICE, securityId, scoredOn);
    expect(run).toMatchObject({ templateVersion: 2, trigger: SCORE_REFRESH_TRIGGER });
    expect(run!.inputs.price_to_bear).toBeUndefined();
    expect(run!.inputs.catalyst_strength).toEqual(current!.inputs.catalyst_strength);
    expect(run!.rawTotal.toString()).toBe(current!.rawTotal.toString());
    expect(await refreshOpportunityScore(db, ALICE, securityId, scoredOn)).toBeNull();
  });

  it("scores again at a lower price, keeping the judgements and their dates, once", async () => {
    const later = addDays(scoredOn, 10);
    await close(later, "6");
    expect(await refreshOpportunityScore(db, ALICE, securityId, later)).not.toBeNull();
    const [now, before] = await runs().history(securityId, "opportunity");
    expect(now!.trigger).toBe(SCORE_REFRESH_TRIGGER);
    expect(now!.asOf).toBe(later);
    expect(now!.rawTotal.greaterThan(before!.rawTotal)).toBe(true);
    expect(now!.inputs.bear_loss?.asOf).toBe(later);
    for (const key of ["catalyst_strength", "portfolio_fit"]) expect(now!.inputs[key]).toEqual(before!.inputs[key]);
    expect(judgedOn(now!)).toBe(scoredOn);
    expect(await refreshOpportunityScore(db, ALICE, securityId, later)).toBeNull();
    const audit = await client.query<{ actor: string }>("select actor from audit_log where entity_type = 'score_runs' and entity_id = $1", [now!.id]);
    expect(audit.rows).toEqual([{ actor: "system" }]);
  });

  it("finds the price at which the company becomes a pick, and scoring at that price agrees", async () => {
    expect(await loadPickPrice(db, BOB, securityId, scoredOn)).toBeNull();
    // Cheap enough is not enough: no price makes a pick before its case against is accepted (D-206).
    expect((await loadPickPrice(db, ALICE, securityId, scoredOn))!.result).toMatchObject({ kind: "not_by_price", reasons: [expect.stringMatching(/no accepted case against/)] });
    await acceptedBearCase();
    const pick = await loadPickPrice(db, ALICE, securityId, scoredOn);
    expect(pick).toMatchObject({ priceDate: scoredOn, currency: "AUD" });
    expect(pick!.price.toFixed(2)).toBe("15.00");
    if (pick!.result.kind !== "at") throw new Error(JSON.stringify(pick!.result));
    // Today and the weekly briefing show the same price.
    expect(await loadWaitFor(db, ALICE, [{ securityId, ticker: "RF" }], scoredOn)).toEqual({
      looked: 1,
      waiting: [{ securityId, code: "RF", price: `$${pick!.result.price.toFixed(2)}`, percentLower: pick!.result.fall.times(100).toFixed(0) }],
    });
    // Down a few percent a day: a fall this big in one day, with no trading to explain it, waits for a new valuation (D-118).
    const later = addDays(scoredOn, 10);
    const target = pick!.result.price;
    for (let day = 1; day <= 10; day += 1) await close(addDays(scoredOn, day), toDecimal(15).minus(toDecimal(15).minus(target).times(day).div(10)).toFixed(4, 1));
    const run = await refreshOpportunityScore(db, ALICE, securityId, later);
    expect(run!.verdict!.action).toBe("special_situation");
    expect((await loadPickPrice(db, ALICE, securityId, later))!.result).toEqual({ kind: "now" });
    // The daily scoring made it a pick, so the morning's alerts say so; a week later it is no longer news.
    expect(await loadNewPicks(db, ALICE, later)).toContainEqual(expect.objectContaining({ securityId, since: later, score: run!.total!.toFixed(0) }));
    expect(await loadNewPicks(db, BOB, later)).toEqual([]);
    expect((await loadNewPicks(db, ALICE, addDays(later, 8))).map((p) => p.securityId)).not.toContain(securityId);
  });

  it("finds the pick price on the day a valuation was saved with that day's own price", async () => {
    const inputs = { ...exampleValuationInputs, price: "15", priceDate: scoredOn };
    await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: scoredOn, inputs, dataSnapshot: { source: "test" }, changeSummary: "Today's price (made-up)" });
    await acceptedBearCase();
    const pick = await loadPickPrice(db, ALICE, securityId, scoredOn);
    expect(pick).toMatchObject({ priceDate: scoredOn, result: { kind: "at" } });
  });

  it("works the verdict out again when a quality score is saved", async () => {
    const draft = await scoreDraftsRepository(db, ALICE).create({
      securityId,
      kind: "quality",
      templateId: QUALITY_STANDARD_V1.id,
      judgements: { pricing_power: { score: 5, reason: "Made-up." } },
      metrics: {},
      source: "test",
    });
    expect((await runs().history(securityId, "opportunity", 1))[0]!.verdict?.action).not.toBe("insufficient_evidence");
    expect(await saveScoreDraft(db, ALICE, draft, scoredOn)).toBeNull();
    // Too little evidence for a quality total, so the opportunity can no longer be called.
    const [now] = await runs().history(securityId, "opportunity", 1);
    expect(now).toMatchObject({ trigger: SCORE_REFRESH_TRIGGER, verdict: { action: "insufficient_evidence" } });
  });

  it("queues a scored company ollie neither holds nor watches, until it is turned down (D-112)", async () => {
    const later = addDays(scoredOn, 10);
    await close(later, "6");
    const mine = async () => (await loadStaleResearch(db, ALICE, later)).filter((i) => i.securityId === securityId);
    const [item] = await mine();
    expect(item).toMatchObject({ securityId, held: false, watched: false });
    expect(await loadStaleResearch(db, BOB, later)).toEqual([]);
    const ideas = ideasRepository(db, ALICE);
    for (const stage of ["spotted", "dropped"] as const) await ideas.addStep(securityId, { stage, reason: "Made-up reason for the step", source: "Made-up", occurredOn: later });
    expect(await mine()).toEqual([]);
  });

  it("knows about news after the valuation until it is valued again (D-115)", async () => {
    const news = async (day: PlainDate) => (await loadOpportunityFacts(db, ALICE, securityId, day)).gates.newsSinceValuation;
    expect(await news(scoredOn)).toBeNull();
    await eventsRepository(db, ALICE).addManual({ securityIds: [securityId], kind: "announcement", category: "guidance", occurredOn: addDays(scoredOn, 1), title: "Guidance cut (made-up)", materiality: "material", sourceDescription: "Made-up announcement" });
    const later = addDays(scoredOn, 2);
    // Not yet out on the day itself.
    expect(await news(scoredOn)).toBeNull();
    expect(await news(later)).toBe("2026-12-20: Guidance cut (made-up)");
    await valuationsRepository(db, ALICE).saveVersion({ securityId, asOf: later, inputs: exampleValuationInputs, dataSnapshot: { source: "test" }, changeSummary: "Redone after the guidance cut (made-up)" });
    expect(await news(later)).toBeNull();
  });

  it("does not hide a company from the re-research queue", async () => {
    const lists = watchlistsRepository(db, ALICE);
    const list = await lists.createWatchlist({ name: "Made-up list" });
    await lists.addItem({ watchlistId: list.id, securityId });
    const later = addDays(scoredOn, 10);
    await close(later, "6");
    expect((await refreshScores(db, ALICE, later)).updated).toBeGreaterThan(0);
    const item = (await loadStaleResearch(db, ALICE, later)).find((i) => i.securityId === securityId);
    expect(item?.stale).toContainEqual({ what: "opportunity_score", doneOn: scoredOn });
  });
});
