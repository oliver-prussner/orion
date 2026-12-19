/**
 * Research playbooks by company type (issue #237, PRODUCT_SPEC §19). Each one
 * adds what research on that kind of company must cover, and which valuation
 * method fits, to the research instructions. Versioned like the template: a
 * change to a playbook's text bumps its version, and imported research records
 * the playbook and version it followed.
 *
 * The idea of analyst playbooks kept as versioned text comes from TradingAgents
 * and FinRobot (both Apache-2.0); no code was copied. See docs/PRIOR_ART.md.
 */

export const PLAYBOOK_IDS = ["general", "explorer", "producing_miner", "biotech", "bank", "reit", "software"] as const;
export type PlaybookId = (typeof PLAYBOOK_IDS)[number];

export interface Playbook {
  readonly id: PlaybookId;
  readonly version: number;
  /** Shown in the company-type picker. */
  readonly title: string;
  /** Which companies it is for. */
  readonly appliesTo: string;
  /** What the research must cover, beyond the template. Empty for the general playbook. */
  readonly mustCover: readonly string[];
  /** The valuation approach that fits, and what to avoid. */
  readonly valuation: string;
}

export const PLAYBOOKS: readonly Playbook[] = [
  {
    id: "general",
    version: 1,
    title: "General company",
    appliesTo: "Companies with established revenue that none of the other playbooks fits.",
    mustCover: [],
    valuation: "A free-cash-flow DCF with bear, base and bull scenarios, cross-checked against the multiples of close competitors.",
  },
  {
    id: "explorer",
    version: 1,
    title: "Mineral explorer or developer",
    appliesTo: "Mining and energy companies with no production yet: explorers, and developers working through studies and construction.",
    mustCover: [
      "Mineral resources and ore reserves as last reported under the JORC Code (or NI 43-101 / S-K 1300): category (measured, indicated, inferred; proved, probable), tonnes, grade, contained metal, cut-off grade, the competent person and the report date.",
      "The project's stage (exploration, scoping study, pre-feasibility, definitive feasibility, final investment decision, construction) and the dates the company has given for the next steps.",
      "Study economics exactly as the company reported them (NPV, discount rate, IRR, capital cost, operating cost, assumed commodity prices and exchange rate), as company guidance, never as fact.",
      "Cash at the end of the latest quarter and net operating and investing cash flow from the latest Appendix 5B (or 10-Q), and the history of placements, options and convertible notes since listing.",
      "How the capital cost would be funded (debt, equity, offtake prepayment, partner), and any offtake or partnership agreements.",
      "Permits and approvals still needed, native title and heritage matters, and the jurisdiction's record on mining approvals and royalties.",
      "Largest shareholders and any change in substantial holders in the past year.",
    ],
    valuation:
      "Risked net asset value (Orion's explorer method: study NPV risked by stage, less funding dilution) or enterprise value per resource unit against peers at the same stage. Do not use a DCF of management's study as if the project were built.",
  },
  {
    id: "producing_miner",
    version: 1,
    title: "Producing miner",
    appliesTo: "Mining and energy companies with at least one operating mine or field.",
    mustCover: [
      "Ore reserves, mineral resources and the implied mine life of each operation, with the report date.",
      "Production and all-in sustaining cost (or cash cost) guidance for each of the last three years against what was delivered.",
      "The commodity prices and exchange rates behind any guidance, and the hedge book (volume, price, term).",
      "Sustaining against growth capital spending, and the next expansion or replacement project with its stage.",
      "Net debt, debt maturities and covenants, and how the balance sheet would cope with prices 30% lower.",
      "Rehabilitation and closure provisions, and royalty or tax changes in each jurisdiction.",
    ],
    valuation:
      "A DCF or net asset value per operation over the reserve life at stated commodity price decks, with sensitivity to price and exchange rate. Never value on spot prices alone.",
  },
  {
    id: "biotech",
    version: 1,
    title: "Biotech or drug developer",
    appliesTo: "Drug, device and diagnostics developers without established product revenue.",
    mustCover: [
      "Each pipeline asset: indication, mechanism, trial phase, trial design, primary endpoints, and the dates of the next readouts as the company gave them.",
      "Results so far with their statistics as reported (effect size, confidence interval or p-value, patient numbers, safety findings); say plainly when a trial was small, open-label or missed its primary endpoint.",
      "The regulatory path (FDA, TGA, EMA) and any special designations, and what approval would still need.",
      "Cash at the end of the latest quarter and net operating cash flow from the latest Appendix 4C (or 10-Q), and the history of capital raisings.",
      "Licensing and partnership deals: upfront payments, milestone payments and royalty rates as disclosed.",
      "Patent expiry dates and competing therapies already approved or in late trials.",
    ],
    valuation:
      "Milestone-risked value: each asset's possible value multiplied by its probability of reaching market, using phase success rates from a published study that you cite. Do not use a DCF of management's sales forecasts.",
  },
  {
    id: "bank",
    version: 1,
    title: "Bank or lender",
    appliesTo: "Banks, building societies and other balance-sheet lenders.",
    mustCover: [
      "Net interest margin and loan growth by loan type over the last three years.",
      "Arrears, impaired loans and loan-loss charges, and how they compare with the last downturn.",
      "Common equity tier 1 (CET1) ratio against the regulator's minimum and the bank's own target.",
      "Funding mix: share of customer deposits, wholesale funding and its maturities.",
      "Cost-to-income ratio, return on equity, and the dividend payout ratio and franking.",
    ],
    valuation:
      "Price to book value against return on equity, and a dividend discount model. Do not use enterprise value, EBITDA or a free-cash-flow DCF: debt is a bank's raw material, not its financing.",
  },
  {
    id: "reit",
    version: 1,
    title: "Property trust (REIT)",
    appliesTo: "Real estate investment trusts and other listed property owners.",
    mustCover: [
      "The portfolio by sector and location: occupancy, weighted average lease expiry (WALE), and the capitalisation rates used in the latest valuations.",
      "Net tangible assets (NTA) per unit and how it moved over the last three years.",
      "Gearing, covenant headroom, debt maturities and the share of debt hedged.",
      "Funds from operations (FFO) and adjusted FFO per unit, and the distribution payout ratio.",
      "Development pipeline and committed capital spending.",
      "Whether management is internal or external, and the fees paid.",
    ],
    valuation: "Price against NTA per unit, AFFO yield, and the capitalisation rate the price implies, against peers in the same property sector.",
  },
  {
    id: "software",
    version: 1,
    title: "Software or subscription business",
    appliesTo: "Software, platform and other subscription businesses.",
    mustCover: [
      "Revenue model and the share that recurs; annual recurring revenue (ARR) where disclosed, with the company's definition.",
      "Net revenue retention, churn and customer concentration, as disclosed.",
      "Gross margin, and how much development cost is capitalised rather than expensed.",
      "Share-based payments and the yearly increase in share count.",
      "Customer acquisition cost and payback, only where the company discloses them; do not estimate them.",
    ],
    valuation:
      "A DCF with an explicit path to mature margins, cross-checked with enterprise value to revenue against peers growing at a similar rate, and a reverse DCF of what the price already assumes.",
  },
];

export function findPlaybook(id: string): Playbook | undefined {
  return PLAYBOOKS.find((p) => p.id === id);
}

/** The playbook as a section of the research instructions. */
export function playbookInstructions(playbook: Playbook): string {
  const cover = playbook.mustCover.length
    ? `

This company is treated as: ${playbook.title}. ${playbook.appliesTo} Besides the template, the report must cover the points below, each with claims and sources like everything else. If a point cannot be answered from the evidence, say so; do not fill the gap with estimates.

${playbook.mustCover.map((item) => `- ${item}`).join("\n")}`
    : `

This company is treated as: ${playbook.title}. ${playbook.appliesTo}`;
  return `

## Company type playbook (${playbook.id}, version ${playbook.version})${cover}

Valuation approach that fits this kind of company (describe it in the assessment; Orion's valuation tools do the arithmetic): ${playbook.valuation}

Record the playbook in the file as \`"playbook": { "id": "${playbook.id}", "version": ${playbook.version} }\`.`;
}
