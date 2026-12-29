import { describe, expect, it } from "vitest";
import { QUALITY_STANDARD_V1, OPPORTUNITY_CURRENT, plainDate, toDecimal } from "@/core/finance";
import { scoreEvidence, type ScoreEvidence } from "./evidence-gaps";

const none = { inputs: {}, gaps: {} };
const filler = (e: ScoreEvidence, key: string) => e.gaps.find((g) => g.key === key)?.filler;
const stored = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, {} as never]));
const judgement = { score: 5, reason: "Made-up." };

describe("scoreEvidence (D-084)", () => {
  it("says who can fill each gap, the largest first, and what the score would rest on", () => {
    const e = scoreEvidence({
      template: QUALITY_STANDARD_V1,
      run: { templateId: "quality-standard", coverage: toDecimal("0.09"), inputs: stored(["moat_rubric", "current_ratio"]) },
      draft: { templateId: "quality-standard", judgements: { moat_rubric: judgement, pricing_power: judgement }, metrics: {} },
      measured: { inputs: stored(["current_ratio", "interest_cover"]), gaps: { roic_5y: "ROIC needs at least 3 annual periods; 0 available. Borrowings not reported for FY2025.", eps_cagr_5y: "EPS growth needs at least 3 years of figures; 2 available." } },
    });
    expect(filler(e, "moat_rubric")).toBeUndefined();
    expect(filler(e, "pricing_power")).toBe("ollie");
    expect(filler(e, "interest_cover")).toBe("orion");
    expect(filler(e, "roic_5y")).toBe("claude_report");
    expect(filler(e, "eps_cagr_5y")).toBe("nobody");
    expect(filler(e, "governance")).toBe("claude_research");
    expect(e.gaps.map((g) => g.points.toNumber())).toEqual([...e.gaps.map((g) => g.points.toNumber())].sort((a, b) => b - a));
    // Moat 25 / 5 = 5 each for two judgements, financial strength 20 / 5 = 4 each for two figures: 18 of 100.
    expect([e.now.toString(), e.next.toString()]).toEqual(["0.09", "0.18"]);
  });

  it("counts only what a proposal holds, since saving it replaces the judgements before it", () => {
    const e = scoreEvidence({
      template: QUALITY_STANDARD_V1,
      run: { templateId: "quality-standard", coverage: toDecimal("0.05"), inputs: stored(["moat_rubric"]) },
      draft: { templateId: "quality-standard", judgements: { governance: judgement }, metrics: {} },
      measured: none,
    });
    expect(e.next.toString()).toBe("0.0375");
  });

  it("starts from nothing when the saved score used another template, and gives one reason for accounts not stored", () => {
    const e = scoreEvidence({
      template: QUALITY_STANDARD_V1,
      run: { templateId: "quality-producer", coverage: toDecimal("0.8"), inputs: stored(["roic_5y"]) },
      draft: null,
      measured: { inputs: {}, gaps: { all: "No annual statements stored." } },
    });
    expect(e.now.toString()).toBe("0");
    expect(e.gaps).toHaveLength(24);
    expect(filler(e, "roic_5y")).toBe("claude_report");
  });

  it("reads why a price-based factor is missing", () => {
    const e = scoreEvidence({
      template: OPPORTUNITY_CURRENT,
      run: null,
      draft: null,
      measured: { inputs: {}, gaps: { excess_return_3y: "Set a required return in your investment policy.", price_to_200d: "Only 40 days of prices so far; 200 needed for the average.", bear_loss: "No valuation yet." } },
    });
    expect([filler(e, "excess_return_3y"), filler(e, "price_to_200d"), filler(e, "bear_loss")]).toEqual(["ollie", "orion", "claude_research"]);
  });

  it("sends ollie to what Claude has already prepared, so nobody prepares it twice", () => {
    const quality = { template: QUALITY_STANDARD_V1, run: null, draft: null, measured: { inputs: {}, gaps: { interest_cover: "Interest expense not reported for FY2025.", eps_cagr_5y: "EPS growth needs at least 3 years of figures; 2 available." } } };
    const waitsOn = (e: ScoreEvidence, key: string) => e.gaps.find((g) => g.key === key)?.waitsOn;
    const read = { inputs: stored(["interest_cover"]), gaps: { eps_cagr_5y: "EPS growth needs at least 3 years of figures; 2 available.", roic_5y: "Borrowings not reported for FY2025." } };
    const accounts = scoreEvidence({ ...quality, waiting: new Set(["accounts"]), accepted: read });
    // Interest cover is 4 of 100, and counts in what the score becomes.
    expect([accounts.now.toString(), accounts.next.toString()]).toEqual(["0", "0.04"]);
    // A line the waiting copy leaves out too is still Claude's to find.
    expect(filler(accounts, "roic_5y")).toBe("claude_report");
    expect([filler(accounts, "interest_cover"), waitsOn(accounts, "interest_cover")]).toEqual(["ollie", "accounts"]);
    expect([filler(accounts, "eps_cagr_5y"), filler(accounts, "governance")]).toEqual(["nobody", "claude_research"]);
    expect(filler(scoreEvidence({ ...quality, waiting: new Set(["valuation", "research"]) }), "interest_cover")).toBe("claude_report");

    const opportunity = { template: OPPORTUNITY_CURRENT, run: null, draft: null, measured: { inputs: {}, gaps: { bear_loss: "No valuation yet.", growth_gap: "Explorer valuations have no revenue forecast to compare with the price.", claims_checked: "No accepted research yet." } } };
    const both = scoreEvidence({ ...opportunity, waiting: new Set(["valuation", "research"]), accepted: { inputs: stored(["bear_loss", "claims_checked"]), gaps: opportunity.measured.gaps } });
    expect(["bear_loss", "claims_checked", "growth_gap"].map((k) => waitsOn(both, k))).toEqual(["valuation", "research", undefined]);
    expect(filler(scoreEvidence(opportunity), "bear_loss")).toBe("claude_research");
  });

  it("stops asking for what was looked for and has no source, until it is worth another look (D-141)", () => {
    const at = (today: string) =>
      scoreEvidence({
        template: QUALITY_STANDARD_V1,
        run: null,
        draft: { templateId: "quality-standard", judgements: { governance: judgement }, metrics: {} },
        measured: { inputs: {}, gaps: { eps_cagr_5y: "EPS growth needs at least 3 years of figures; 2 available." } },
        searched: { today: plainDate(today), factors: Object.fromEntries(["market_share", "governance", "eps_cagr_5y"].map((k) => [k, { reason: "No share figure in two industry reports.", on: plainDate("2026-12-01") }])) },
      });
    const now = at("2026-12-30");
    expect(now.gaps.find((g) => g.key === "market_share")).toMatchObject({ filler: "not_found", why: "Looked for on 2026-12-01: No share figure in two industry reports." });
    // What waits for ollie, or cannot exist yet, keeps its own reason.
    expect([filler(now, "governance"), filler(now, "eps_cagr_5y"), filler(now, "pricing_power")]).toEqual(["ollie", "nobody", "claude_research"]);
    expect([filler(at("2027-03-31"), "market_share"), filler(at("2027-04-01"), "market_share")]).toEqual(["not_found", "claude_research"]);
  });
});
