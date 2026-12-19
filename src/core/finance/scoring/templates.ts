import type { RubricSubFactor, ScoreTemplate } from "./types";

/**
 * Starting templates (D-041). Weights and thresholds are stated judgement, not
 * fitted to data, and are labelled "untested" until Orion's own record can test
 * them (PRODUCT_SPEC §20). A change is a new version, never an edit to a published one.
 */

const rubric = (key: string, label: string, levels: RubricSubFactor["levels"]): RubricSubFactor => ({ key, label, kind: "rubric", levels });

export const QUALITY_STANDARD_V1: ScoreTemplate = {
  id: "quality-standard",
  version: 1,
  kind: "quality",
  label: "Quality: standard (industrials, technology, consumer, healthcare with revenue)",
  pillars: [
    {
      key: "moat",
      label: "Business quality and moat",
      weight: 25,
      why: "Returns on capital that stay above the cost of capital are the most reliable sign of a durable business.",
      subFactors: [
        { key: "roic_5y", label: "Return on invested capital, 5-year average", kind: "metric", unit: "fraction (0.12 = 12%)", anchors: [{ at: "0.05", score: 0 }, { at: "0.10", score: 5 }, { at: "0.20", score: 10 }] },
        { key: "roic_stability", label: "ROIC variability, standard deviation over 5 years", kind: "metric", unit: "fraction", anchors: [{ at: "0.02", score: 10 }, { at: "0.05", score: 5 }, { at: "0.10", score: 0 }] },
        rubric("pricing_power", "Pricing power", ["Prices fall or follow costs down", "Price rises lose volume", "Passes on cost inflation", "Real price rises with stable volume", "Repeated real price rises, volume growing"]),
        rubric("moat_rubric", "Competitive advantage", ["None: commodity product", "Temporary edge", "One modest advantage", "One strong advantage (switching costs, network, scale, IP, licence)", "Several strong advantages reinforcing each other"]),
        rubric("market_share", "Market share trend", ["Losing share fast", "Losing share slowly", "Stable", "Gaining", "Gaining fast in a growing market"]),
      ],
    },
    {
      key: "financial_strength",
      label: "Financial strength",
      weight: 20,
      why: "A weak balance sheet turns a bad year into a permanent loss.",
      subFactors: [
        { key: "net_debt_to_ebitda", label: "Net debt / EBITDA", kind: "metric", unit: "times (negative = net cash)", anchors: [{ at: "0", score: 10 }, { at: "2", score: 5 }, { at: "4", score: 0 }] },
        { key: "interest_cover", label: "EBIT / interest expense", kind: "metric", unit: "times", anchors: [{ at: "1.5", score: 0 }, { at: "4", score: 5 }, { at: "10", score: 10 }] },
        { key: "current_ratio", label: "Current assets / current liabilities", kind: "metric", unit: "times", anchors: [{ at: "0.8", score: 0 }, { at: "1.2", score: 5 }, { at: "2", score: 10 }] },
        { key: "cash_conversion", label: "Free cash flow / net profit, 3-year average", kind: "metric", unit: "fraction", anchors: [{ at: "0.3", score: 0 }, { at: "0.8", score: 5 }, { at: "1.1", score: 10 }] },
        { key: "share_growth_3y", label: "Share count growth a year, 3 years", kind: "metric", unit: "fraction a year", anchors: [{ at: "0", score: 10 }, { at: "0.03", score: 5 }, { at: "0.10", score: 0 }] },
      ],
    },
    {
      key: "growth",
      label: "Growth",
      weight: 20,
      why: "Value comes from future cash flows; growth at good returns compounds.",
      subFactors: [
        { key: "revenue_cagr_5y", label: "Revenue growth a year, 5 years", kind: "metric", unit: "fraction a year", anchors: [{ at: "0", score: 0 }, { at: "0.08", score: 5 }, { at: "0.20", score: 10 }] },
        { key: "eps_cagr_5y", label: "EPS growth a year, 5 years", kind: "metric", unit: "fraction a year", anchors: [{ at: "0", score: 0 }, { at: "0.08", score: 5 }, { at: "0.20", score: 10 }] },
        { key: "fcf_ps_cagr_5y", label: "Free cash flow per share growth a year, 5 years", kind: "metric", unit: "fraction a year", anchors: [{ at: "0", score: 0 }, { at: "0.08", score: 5 }, { at: "0.20", score: 10 }] },
        rubric("runway", "Reinvestment runway", ["Market saturated", "Little room left", "Room to double", "Room to grow several times", "Small share of a large, growing market"]),
        rubric("growth_trend", "Recent growth trend", ["Shrinking", "Slowing sharply", "Steady", "Accelerating", "Accelerating with rising margins"]),
      ],
    },
    {
      key: "management",
      label: "Management and capital allocation",
      weight: 15,
      why: "Managers decide where the cash goes; poor allocation destroys good businesses.",
      subFactors: [
        { key: "guidance_delivery", label: "Share of guidance and promised milestones delivered", kind: "metric", unit: "fraction", anchors: [{ at: "0.3", score: 0 }, { at: "0.6", score: 5 }, { at: "0.9", score: 10 }] },
        rubric("capital_allocation", "Capital allocation record", ["Value-destroying deals or raises", "Mixed, some costly mistakes", "Sensible, unremarkable", "Disciplined: buybacks cheap, raises dear", "Outstanding long record"]),
        rubric("insider_alignment", "Insider ownership and buying", ["Insiders selling heavily", "Little ownership", "Meaningful ownership", "Large ownership", "Large ownership and recent on-market buying"]),
        rubric("governance", "Governance", ["Serious red flags", "Several concerns", "Ordinary", "Clean, independent board", "Exemplary disclosure and pay"]),
      ],
    },
    {
      key: "industry",
      label: "Industry and durability",
      weight: 20,
      why: "A good company in a shrinking or brutal industry fights the tide; durability covers what can break it.",
      subFactors: [
        { key: "industry_growth", label: "Industry growth a year", kind: "metric", unit: "fraction a year", anchors: [{ at: "-0.02", score: 0 }, { at: "0.03", score: 5 }, { at: "0.08", score: 10 }] },
        rubric("competitive_intensity", "Competitive intensity", ["Price war", "Many similar rivals", "Several rivals, rational", "Few rivals, rational", "Dominant or protected"]),
        rubric("cyclicality", "Cyclicality", ["Extreme boom and bust", "Strongly cyclical", "Moderately cyclical", "Mildly cyclical", "Defensive"]),
        { key: "customer_concentration", label: "Largest customer share of revenue", kind: "metric", unit: "fraction", anchors: [{ at: "0.05", score: 10 }, { at: "0.2", score: 5 }, { at: "0.5", score: 0 }] },
        rubric("disruption", "Regulatory, disruption and key-person exposure", ["Existential threat visible", "Serious exposure", "Ordinary exposure", "Low exposure", "Very low exposure"]),
      ],
    },
  ],
};

export const QUALITY_EXPLORER_V1: ScoreTemplate = {
  id: "quality-explorer",
  version: 1,
  kind: "quality",
  label: "Quality: explorer or developer (miners before production)",
  pillars: [
    {
      key: "asset_quality",
      label: "Asset quality",
      weight: 30,
      why: "The orebody decides whether a mine can ever pay; nothing else can fix a poor one.",
      subFactors: [
        rubric("resource_scale", "Resource size", ["No resource", "Small, single lens", "Enough for a small mine", "Enough for a long-life mine", "Tier-one scale"]),
        rubric("grade", "Grade against peers", ["Bottom quartile", "Below median", "Median", "Top half", "Top decile"]),
        rubric("jorc_confidence", "Resource confidence (JORC category)", ["Exploration target only", "Mostly inferred", "Indicated", "Measured and indicated", "Reserves declared"]),
        rubric("metallurgy", "Metallurgy and processing", ["Untested or poor", "Early tests, issues", "Acceptable", "Good recoveries", "Simple, proven flowsheet"]),
      ],
    },
    {
      key: "funding",
      label: "Funding runway and dilution",
      weight: 25,
      why: "Explorers die from running out of cash; dilution decides how much of any success shareholders keep.",
      subFactors: [
        { key: "runway_quarters", label: "Quarters of cash at current spend (Appendix 5B)", kind: "metric", unit: "quarters", anchors: [{ at: "2", score: 0 }, { at: "4", score: 5 }, { at: "8", score: 10 }] },
        { key: "dilution_3y", label: "Share count growth a year, 3 years", kind: "metric", unit: "fraction a year", anchors: [{ at: "0.03", score: 10 }, { at: "0.15", score: 5 }, { at: "0.40", score: 0 }] },
      ],
    },
    {
      key: "management",
      label: "Management track record",
      weight: 20,
      why: "Teams that have found or built mines before do it again more often.",
      subFactors: [
        rubric("track_record", "Discoveries or builds by this team", ["None and promoters only", "Little relevant experience", "Some relevant experience", "Has built or found one", "Several successes"]),
        { key: "insider_ownership", label: "Board and management ownership", kind: "metric", unit: "fraction of shares", anchors: [{ at: "0.01", score: 0 }, { at: "0.05", score: 5 }, { at: "0.15", score: 10 }] },
      ],
    },
    {
      key: "path_to_production",
      label: "Path to production",
      weight: 15,
      why: "Each study and permit removes a reason the project may never be built.",
      subFactors: [
        rubric("study_stage", "Study stage", ["Drilling only", "Scoping", "Pre-feasibility", "Definitive feasibility", "Funded and building"]),
        rubric("permits", "Permits and approvals", ["None started", "Early", "Main approvals lodged", "Main approvals granted", "Fully permitted"]),
      ],
    },
    {
      key: "commodity_jurisdiction",
      label: "Commodity and jurisdiction",
      weight: 10,
      why: "Price and sovereign risk sit outside the company's control but decide its economics.",
      subFactors: [
        rubric("commodity_outlook", "Commodity outlook", ["Structural oversupply", "Weak", "Balanced", "Tightening", "Structural deficit"]),
        rubric("jurisdiction", "Jurisdiction", ["High sovereign risk", "Elevated risk", "Moderate", "Stable", "Tier-one mining jurisdiction"]),
      ],
    },
  ],
};

export const OPPORTUNITY_V1: ScoreTemplate = {
  id: "opportunity",
  version: 1,
  kind: "opportunity",
  label: "Opportunity: is buying now likely to reward the risk?",
  pillars: [
    {
      key: "expected_return",
      label: "Risk-adjusted expected return",
      weight: 30,
      why: "The point of investing; it already folds in the probability of each scenario.",
      subFactors: [
        { key: "excess_return_3y", label: "Expected return a year over 3 years, minus required return", kind: "metric", unit: "fraction a year", anchors: [{ at: "-0.05", score: 0 }, { at: "0", score: 5 }, { at: "0.15", score: 10 }] },
        { key: "upside_to_downside", label: "Upside to bull value / downside to bear value", kind: "metric", unit: "times", anchors: [{ at: "0.5", score: 0 }, { at: "1", score: 2.5 }, { at: "2", score: 5 }, { at: "4", score: 10 }] },
      ],
    },
    {
      key: "downside",
      label: "Downside protection",
      weight: 15,
      why: "Avoiding large losses matters more than catching every gain.",
      subFactors: [
        { key: "bear_loss", label: "Loss to bear-case value", kind: "metric", unit: "fraction (0.3 = 30% loss)", anchors: [{ at: "0.1", score: 10 }, { at: "0.35", score: 5 }, { at: "0.6", score: 0 }] },
        { key: "price_to_bear", label: "Price / bear-case value", kind: "metric", unit: "times", anchors: [{ at: "1", score: 10 }, { at: "1.3", score: 5 }, { at: "2", score: 0 }] },
      ],
    },
    {
      key: "expectation_gap",
      label: "Expectation gap",
      weight: 20,
      why: "Returns come from the market being wrong; this measures how far the evidence differs from what the price implies.",
      subFactors: [
        { key: "growth_gap", label: "Orion base-case growth minus growth implied by the price (reverse DCF)", kind: "metric", unit: "fraction a year", anchors: [{ at: "-0.05", score: 0 }, { at: "0", score: 5 }, { at: "0.05", score: 10 }] },
        rubric("surprise_record", "Recent results against guidance and forecasts", ["Repeated misses", "Recent miss", "In line", "Recent beat", "Repeated beats"]),
        rubric("revisions", "Direction of estimates and guidance", ["Cut sharply", "Cut", "Unchanged or unknown", "Raised", "Raised repeatedly"]),
      ],
    },
    {
      key: "catalysts",
      label: "Catalysts and timing",
      weight: 15,
      why: "A gap closes faster when something forces the market to look.",
      subFactors: [
        rubric("catalyst_strength", "Dated catalysts in the next 12 months", ["None", "Vague or distant", "One likely, modest", "One likely, material", "Several likely and material"]),
        { key: "price_to_200d", label: "Price / 200-day average (confirmation only)", kind: "metric", unit: "times", anchors: [{ at: "0.8", score: 2.5 }, { at: "1", score: 5 }, { at: "1.2", score: 7.5 }] },
      ],
    },
    {
      key: "evidence",
      label: "Evidence strength",
      weight: 10,
      why: "A thesis on thin or unverified evidence should rank below one built on filings.",
      subFactors: [
        { key: "claims_checked", label: "Share of research claims checked against sources", kind: "metric", unit: "fraction", anchors: [{ at: "0", score: 0 }, { at: "0.5", score: 5 }, { at: "0.9", score: 10 }] },
        rubric("independent_confirmation", "Independent confirmation", ["Single promotional source", "Company only", "Company plus one other", "Several independent sources", "Filings and independent data agree"]),
      ],
    },
    {
      key: "fit",
      label: "Tradability and portfolio fit",
      weight: 10,
      why: "An opportunity you cannot buy in size, or that worsens concentration, is worth less to you.",
      subFactors: [
        { key: "liquidity_multiple", label: "Average daily value traded / intended position", kind: "metric", unit: "times", anchors: [{ at: "1", score: 0 }, { at: "5", score: 5 }, { at: "20", score: 10 }] },
        rubric("portfolio_fit", "Portfolio fit", ["Breaks a policy limit", "Adds to the largest exposure", "Neutral", "Adds a new sector or currency", "Adds a new sector, currency and risk type"]),
      ],
    },
  ],
};

export const SCORE_TEMPLATES: readonly ScoreTemplate[] = [QUALITY_STANDARD_V1, QUALITY_EXPLORER_V1, OPPORTUNITY_V1];

/** A stored score names its template id and version; this finds that exact template. */
export function findTemplate(id: string, version: number): ScoreTemplate | undefined {
  return SCORE_TEMPLATES.find((t) => t.id === id && t.version === version);
}
