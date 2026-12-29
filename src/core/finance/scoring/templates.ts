import type { RubricSubFactor, ScoreTemplate } from "./types";

/**
 * Starting templates (D-041). Weights and thresholds are stated judgement, not
 * fitted to data, and are labelled "untested" until Orion's own record can test
 * them (PRODUCT_SPEC §20). A change is a new version, never an edit to a published one.
 */

const rubric = (key: string, label: string, levels: RubricSubFactor["levels"], share?: number): RubricSubFactor => ({ key, label, kind: "rubric", levels, ...(share ? { share } : {}) });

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

const metric = (key: string, label: string, unit: string, anchors: readonly [string, number][]) => ({
  key,
  label,
  kind: "metric" as const,
  unit,
  anchors: anchors.map(([at, score]) => ({ at, score })),
});

/** Shared judgement rows, worded as in the standard template. */
const capitalAllocation = rubric("capital_allocation", "Capital allocation record", ["Value-destroying deals or raises", "Mixed, some costly mistakes", "Sensible, unremarkable", "Disciplined: buybacks cheap, raises dear", "Outstanding long record"]);
const governance = rubric("governance", "Governance", ["Serious red flags", "Several concerns", "Ordinary", "Clean, independent board", "Exemplary disclosure and pay"]);
const insiderAlignment = rubric("insider_alignment", "Insider ownership and buying", ["Insiders selling heavily", "Little ownership", "Meaningful ownership", "Large ownership", "Large ownership and recent on-market buying"]);

export const QUALITY_PRODUCER_V1: ScoreTemplate = {
  id: "quality-producer",
  version: 1,
  kind: "quality",
  label: "Quality: resource producer (miners and energy companies in production)",
  pillars: [
    {
      key: "asset_quality",
      label: "Asset quality and cost position",
      weight: 25,
      why: "Low-cost, long-life assets survive the bottom of the cycle; high-cost ones are the first to close.",
      subFactors: [
        metric("reserve_life_years", "Reserve life at current production", "years", [["5", 0], ["10", 5], ["20", 10]]),
        rubric("cost_position", "Cost position (all-in sustaining cost against the industry curve)", ["Top quartile cost (most expensive)", "Third quartile", "Second quartile", "Lowest quartile", "Lowest decile"]),
        rubric("asset_diversity", "Number and spread of operating assets", ["One asset, one pit", "One asset", "Two assets", "Several assets", "Diversified portfolio across regions"]),
      ],
    },
    {
      key: "financial_strength",
      label: "Financial strength",
      weight: 25,
      why: "Commodity prices swing; a strong balance sheet is what lets a producer keep going through a downturn without a dilutive raise.",
      subFactors: [
        metric("net_debt_to_ebitda", "Net debt / EBITDA", "times (negative = net cash)", [["0", 10], ["1.5", 5], ["3", 0]]),
        metric("interest_cover", "EBIT / interest expense", "times", [["2", 0], ["5", 5], ["12", 10]]),
        metric("cash_conversion", "Free cash flow / net profit, 3-year average", "fraction", [["0.2", 0], ["0.7", 5], ["1", 10]]),
        metric("share_growth_3y", "Share count growth a year, 3 years", "fraction a year", [["0", 10], ["0.05", 5], ["0.15", 0]]),
      ],
    },
    {
      key: "operations",
      label: "Operating record",
      weight: 20,
      why: "Hitting production and cost guidance year after year shows the assets and team are what they claim.",
      subFactors: [
        metric("guidance_delivery", "Share of production and cost guidance met", "fraction", [["0.4", 0], ["0.7", 5], ["0.9", 10]]),
        metric("roic_5y", "Return on invested capital, 5-year average (through the cycle)", "fraction (0.12 = 12%)", [["0.03", 0], ["0.08", 5], ["0.15", 10]]),
        rubric("operating_record", "Safety, outages and ramp-ups", ["Serious incidents or failed ramp-up", "Repeated outages", "Ordinary", "Reliable", "Industry-leading reliability"]),
      ],
    },
    {
      key: "management",
      label: "Management and capital allocation",
      weight: 15,
      why: "Producers destroy most value through acquisitions and projects bought at the top of the cycle.",
      subFactors: [capitalAllocation, insiderAlignment, governance],
    },
    {
      key: "commodity_jurisdiction",
      label: "Commodity and jurisdiction",
      weight: 15,
      why: "Price and sovereign risk sit outside the company's control but decide its economics.",
      subFactors: [
        rubric("commodity_outlook", "Commodity outlook", ["Structural oversupply", "Weak", "Balanced", "Tightening", "Structural deficit"]),
        rubric("jurisdiction", "Jurisdiction", ["High sovereign risk", "Elevated risk", "Moderate", "Stable", "Tier-one mining jurisdiction"]),
      ],
    },
  ],
};

export const QUALITY_BIOTECH_V1: ScoreTemplate = {
  id: "quality-biotech",
  version: 1,
  kind: "quality",
  label: "Quality: biotech or medtech before steady revenue",
  pillars: [
    {
      key: "pipeline",
      label: "Pipeline and evidence",
      weight: 30,
      why: "Value depends on products reaching patients; each trial stage and each independent validation removes a reason they may not.",
      subFactors: [
        rubric("lead_stage", "Stage of the lead product", ["Preclinical", "Phase 1", "Phase 2", "Phase 3 or pivotal", "Approved and launching"]),
        rubric("clinical_data", "Strength of the clinical data so far", ["Failed or no data", "Weak or uncontrolled", "Encouraging, small trials", "Clear benefit in controlled trials", "Clear benefit confirmed in large trials"]),
        rubric("pipeline_breadth", "Breadth of the pipeline", ["One asset, one indication", "One asset, a few indications", "Two assets", "Several assets", "Platform producing new candidates"]),
        rubric("partner_validation", "Validation by partners or regulators", ["None", "Small academic grants", "Small licensing deal", "Deal with a major pharma or device company", "Several major deals or breakthrough designation"]),
      ],
    },
    {
      key: "funding",
      label: "Funding runway and dilution",
      weight: 25,
      why: "Most biotechs fail by running out of money before the data arrive; dilution decides how much of any success shareholders keep.",
      subFactors: [
        metric("runway_quarters", "Quarters of cash at current spend (Appendix 4C)", "quarters", [["4", 0], ["8", 5], ["16", 10]]),
        metric("dilution_3y", "Share count growth a year, 3 years", "fraction a year", [["0.05", 10], ["0.2", 5], ["0.5", 0]]),
      ],
    },
    {
      key: "market",
      label: "Market and competition",
      weight: 20,
      why: "An approved product is only worth what doctors, patients and payers will use and pay for.",
      subFactors: [
        rubric("addressable_market", "Size of the addressable market", ["Tiny niche", "Small", "Mid-sized", "Large", "Very large and underserved"]),
        rubric("competitive_intensity", "Competition for the same patients", ["Many approved alternatives", "Several strong rivals", "A few rivals", "First or best in class", "No effective alternative"]),
        rubric("reimbursement", "Path to being paid for (PBS, Medicare, insurers)", ["No clear path", "Uncertain", "Likely with conditions", "Clear precedent", "Already reimbursed"]),
      ],
    },
    {
      key: "management",
      label: "Management and governance",
      weight: 15,
      why: "Teams that have taken products through approval before do it again more often, and honest disclosure matters most where outcomes are binary.",
      subFactors: [
        rubric("track_record", "Approvals or exits by this team", ["None and promoters only", "Little relevant experience", "Some relevant experience", "Has taken one product through", "Several successes"]),
        metric("insider_ownership", "Board and management ownership", "fraction of shares", [["0.01", 0], ["0.05", 5], ["0.15", 10]]),
        governance,
      ],
    },
    {
      key: "regulatory_ip",
      label: "Regulatory path and patents",
      weight: 10,
      why: "Patent life sets how long any success pays; a clear regulatory path shortens the wait.",
      subFactors: [
        rubric("ip_life", "Patent protection on the lead product", ["Expired or none", "Under 5 years", "5 to 10 years", "10 to 15 years", "Over 15 years, several families"]),
        rubric("regulatory_pathway", "Regulatory pathway", ["Unclear", "Standard, long", "Standard", "Accelerated or orphan designation", "Breakthrough or priority review"]),
      ],
    },
  ],
};

export const QUALITY_BANK_V1: ScoreTemplate = {
  id: "quality-bank",
  version: 1,
  kind: "quality",
  label: "Quality: bank or lender",
  pillars: [
    {
      key: "profitability",
      label: "Profitability",
      weight: 25,
      why: "A bank's value rests on earning more on its equity than that equity costs, efficiently.",
      subFactors: [
        metric("roe_5y", "Return on equity, 5-year average", "fraction", [["0.06", 0], ["0.1", 5], ["0.15", 10]]),
        metric("cost_to_income", "Cost-to-income ratio", "fraction", [["0.4", 10], ["0.5", 5], ["0.65", 0]]),
        metric("net_interest_margin", "Net interest margin", "fraction", [["0.015", 0], ["0.02", 5], ["0.03", 10]]),
      ],
    },
    {
      key: "capital_liquidity",
      label: "Capital and liquidity",
      weight: 25,
      why: "Banks are leveraged many times over; capital and liquidity decide whether a bad year is survivable without a raise or rescue.",
      subFactors: [
        metric("cet1_ratio", "CET1 capital ratio", "fraction", [["0.09", 0], ["0.11", 5], ["0.13", 10]]),
        metric("liquidity_coverage", "Liquidity coverage ratio", "times", [["1", 0], ["1.2", 5], ["1.4", 10]]),
        rubric("funding_mix", "Funding mix", ["Mostly short-term wholesale", "Heavy wholesale reliance", "Balanced", "Mostly deposits", "Stable retail deposits, little wholesale"]),
      ],
    },
    {
      key: "asset_quality",
      label: "Asset quality",
      weight: 25,
      why: "Bad loans are where banks lose shareholders' money; fast growth into risky lending is how they make them.",
      subFactors: [
        metric("impaired_loans", "Impaired and 90-day past-due loans / gross loans", "fraction", [["0.003", 10], ["0.01", 5], ["0.03", 0]]),
        rubric("loan_growth_risk", "Loan growth against the system", ["Far faster, into new risky segments", "Faster than system", "In line", "Slower, disciplined", "Disciplined through the cycle"]),
        rubric("loan_book_concentration", "Concentration of the loan book", ["One sector or region dominates", "Heavy concentration", "Moderate", "Spread", "Well diversified"]),
      ],
    },
    {
      key: "franchise",
      label: "Franchise",
      weight: 15,
      why: "Cheap, sticky deposits and customer relationships are a bank's moat.",
      subFactors: [
        rubric("deposit_franchise", "Deposit franchise", ["Rate-chasing deposits", "Weak", "Ordinary", "Strong, loyal customers", "Dominant, low-cost deposits"]),
        rubric("market_share", "Market share trend", ["Losing share fast", "Losing share slowly", "Stable", "Gaining", "Gaining fast in a growing market"]),
      ],
    },
    {
      key: "management",
      label: "Management, conduct and capital allocation",
      weight: 10,
      why: "Conduct failures bring fines and remediation for years; capital allocation decides dividends and buybacks.",
      subFactors: [capitalAllocation, governance],
    },
  ],
};

export const QUALITY_REIT_V1: ScoreTemplate = {
  id: "quality-reit",
  version: 1,
  kind: "quality",
  label: "Quality: property trust (A-REIT or REIT)",
  pillars: [
    {
      key: "portfolio",
      label: "Portfolio quality",
      weight: 30,
      why: "Well-located, fully let buildings on long leases to strong tenants are what keep distributions steady.",
      subFactors: [
        metric("occupancy", "Occupancy", "fraction", [["0.9", 0], ["0.95", 5], ["0.99", 10]]),
        metric("wale_years", "Weighted average lease expiry", "years", [["2", 0], ["5", 5], ["10", 10]]),
        rubric("asset_quality", "Location and grade of the buildings", ["Secondary, ageing assets", "Mostly secondary", "Mixed", "Mostly prime", "Prime, well located"]),
        rubric("tenant_quality", "Tenant quality", ["Weak, concentrated tenants", "Some weak tenants", "Ordinary", "Mostly strong tenants", "Government and blue-chip tenants"]),
      ],
    },
    {
      key: "capital",
      label: "Capital strength",
      weight: 25,
      why: "Property trusts fail through debt, not empty buildings: gearing and refinancing risk decide survival when values fall.",
      subFactors: [
        metric("gearing", "Gearing (net debt / total tangible assets)", "fraction", [["0.25", 10], ["0.35", 5], ["0.45", 0]]),
        metric("interest_cover", "Interest cover", "times", [["2", 0], ["3.5", 5], ["5", 10]]),
        metric("debt_maturity_years", "Weighted average debt maturity", "years", [["2", 0], ["4", 5], ["6", 10]]),
        metric("hedged_share", "Share of debt fixed or hedged", "fraction", [["0.3", 0], ["0.6", 5], ["0.9", 10]]),
      ],
    },
    {
      key: "income",
      label: "Income growth",
      weight: 20,
      why: "Distributions should grow with rents and be paid from cash earnings, not borrowings.",
      subFactors: [
        metric("ffo_growth_3y", "Funds from operations per unit growth a year, 3 years", "fraction a year", [["0", 0], ["0.03", 5], ["0.06", 10]]),
        metric("payout_ratio", "Distribution / adjusted funds from operations", "fraction", [["0.75", 10], ["0.9", 5], ["1", 0]]),
        rubric("rent_reversion", "Rent reviews and re-leasing spreads", ["Rents falling sharply", "Rents falling", "Flat", "Fixed increases above inflation", "Strong positive re-leasing spreads"]),
      ],
    },
    {
      key: "management",
      label: "Management and structure",
      weight: 15,
      why: "External managers paid on assets under management can grow the trust at unitholders' expense.",
      subFactors: [
        rubric("structure", "Management structure and fees", ["External, high fees, conflicts", "External, ordinary fees", "External, aligned fees", "Internal", "Internal, low cost, high ownership"]),
        capitalAllocation,
        governance,
      ],
    },
    {
      key: "sector",
      label: "Property sector",
      weight: 10,
      why: "Demand differs by sector: warehouses, offices, shopping centres and childcare face different futures.",
      subFactors: [rubric("sector_outlook", "Outlook for the trust's main property sector", ["Structural decline", "Weak", "Stable", "Growing", "Strong structural growth"])],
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

/**
 * Version 2 (D-079): the same questions, tilted towards big upside. A loss to the bear value was counted three
 * times (upside to downside, loss, and price over bear value, which is the loss written another way), so a share that
 * could be worth four times its price or half of it scored below a safe one worth 1.4 times. It now counts twice, larger
 * gains keep earning points, and having already risen counts half as much.
 */
export const OPPORTUNITY_V2: ScoreTemplate = {
  id: "opportunity",
  version: 2,
  kind: "opportunity",
  label: "Opportunity: is buying now likely to reward the risk?",
  pillars: [
    {
      key: "expected_return",
      label: "Risk-adjusted expected return",
      weight: 35,
      why: "The point of investing; it already folds in the probability of each scenario.",
      subFactors: [
        { key: "excess_return_3y", label: "Expected return a year over 3 years, minus required return", kind: "metric", unit: "fraction a year", anchors: [{ at: "-0.05", score: 0 }, { at: "0", score: 4 }, { at: "0.10", score: 7 }, { at: "0.25", score: 10 }] },
        { key: "upside_to_downside", label: "Upside to bull value / downside to bear value", kind: "metric", unit: "times", anchors: [{ at: "0.5", score: 0 }, { at: "1", score: 2.5 }, { at: "2", score: 5 }, { at: "4", score: 8 }, { at: "8", score: 10 }] },
      ],
    },
    {
      key: "downside",
      label: "Downside protection",
      weight: 10,
      why: "Avoiding large losses matters more than catching every gain.",
      subFactors: [
        { key: "bear_loss", label: "Loss to bear-case value", kind: "metric", unit: "fraction (0.3 = 30% loss)", anchors: [{ at: "0.1", score: 10 }, { at: "0.35", score: 5 }, { at: "0.6", score: 0 }] },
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
        rubric("catalyst_strength", "Dated catalysts in the next 12 months", ["None", "Vague or distant", "One likely, modest", "One likely, material", "Several likely and material"], 2),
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

/** The version every new opportunity score uses. Older runs keep the version they were made with. */
export const OPPORTUNITY_CURRENT = OPPORTUNITY_V2;

export const SCORE_TEMPLATES: readonly ScoreTemplate[] = [QUALITY_STANDARD_V1, QUALITY_EXPLORER_V1, OPPORTUNITY_V1, OPPORTUNITY_V2];

/** A stored score names its template id and version; this finds that exact template. */
export function findTemplate(id: string, version: number): ScoreTemplate | undefined {
  return SCORE_TEMPLATES.find((t) => t.id === id && t.version === version);
}
