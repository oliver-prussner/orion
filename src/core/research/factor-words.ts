/**
 * The facts a score is made of, named for someone who does not read accounts.
 * Templates are versioned and keep their exact labels ("EBIT / interest
 * expense"); these are for the screens. A key means the same measure in every
 * template. Pure.
 */
const PLAIN: Readonly<Record<string, string>> = {
  roic_5y: "Return on the money invested in the business",
  roic_stability: "How much that return swings between years",
  net_debt_to_ebitda: "Net debt against a year's operating earnings (EBITDA)",
  interest_cover: "Operating profit against interest owed",
  current_ratio: "Short-term assets against bills due within a year",
  cash_conversion: "Share of profit that became spare cash",
  share_growth_3y: "Growth in the number of shares",
  dilution_3y: "Growth in the number of shares",
  revenue_cagr_5y: "Sales growth",
  eps_cagr_5y: "Growth in profit a share",
  fcf_ps_cagr_5y: "Growth in spare cash a share",
  guidance_delivery: "Promises and guidance kept",
  industry_growth: "Growth of the industry",
  customer_concentration: "Largest customer's share of sales",
  runway_quarters: "Quarters of cash left at the current spend",
  bear_loss: "Fall to the value if it goes badly",
  price_to_bear: "Price against the value if it goes badly",
  excess_return_3y: "Expected return beyond the return you require",
  upside_to_downside: "Gain if it goes well against loss if it goes badly",
  growth_gap: "Growth in your most likely case beyond what the price assumes",
  price_to_200d: "Price against its 200-day average",
  claims_checked: "Research claims checked against their sources",
  impaired_loans: "Loans overdue or unlikely to be repaid",
  cet1_ratio: "Core capital held against loans (CET1)",
  cost_to_income: "Costs against income",
  liquidity_coverage: "Cash and safe assets for a 30-day squeeze",
  gearing: "Net debt against what it owns",
  payout_ratio: "Share of its cash earnings paid out",
  debt_maturity_years: "Average years until its debts are due",
  ffo_growth_3y: "Growth in cash earnings a unit",
  wale_years: "Average years left on its leases",
  roe_5y: "Return on shareholders' money",
  reserve_life_years: "Years of reserves left at this rate",
  runway: "Room to keep growing",
  revisions: "Which way forecasts and guidance are moving",
  surprise_record: "Recent results against what was expected",
  liquidity_multiple: "A normal day's trading against the most you would hold",
};

export const factorName = (key: string, label: string): string => (Object.hasOwn(PLAIN, key) ? PLAIN[key]! : label);

/** Why a fact is missing, without ratio names. The stored reason keeps its words, since who can fill the gap is read from them. */
export function gapReason(why: string): string {
  return withoutClaimMarks(why)
    .replace(/^No annual statements stored\.$/, "Orion has no annual accounts for this company yet.")
    .replace(/^Only (\d+) days of prices so far; (\d+) needed for the average\.$/, "It takes $2 days of prices; Orion has $1.")
    .replace(/^Only (\d+) days with a price and the number of shares traded; (\d+) needed\.$/, "It takes $2 days of prices and shares traded; Orion has $1.")
    .replace(/^ROIC needs at least (\d+) annual periods; (\d+) available\./, "It takes at least $1 years of accounts; Orion has $2.")
    .replace(/^Cash conversion needs at least (\d+) years with a profit from the business; (\d+) available\./, "It takes at least $1 years with a profit from the business; there are $2.")
    .replace(/^[A-Z][\w ]+ growth needs at least (\d+) years of figures; (\d+) available\./, "It takes at least $1 years of figures; Orion has $2.")
    .replace(/^[A-Z][\w ]+ growth needs at least (\d+) years of figures\./, "It takes at least $1 years of figures.")
    .replace(/^[A-Z][\w ]+ growth is not meaningful when the first year is zero or negative\./, "There is no growth rate to give when the first year was zero or a loss.");
}

/** Where a measured fact came from, without the words Orion keeps for its own record. */
export function measuredReason(source: string): string {
  return source
    .replace(/^Stored annual statements/, "From its annual accounts")
    .replace(/ Used as forecast: Not enough resolved forecasts to learn from yet \([^)]*\)\./, " Orion has too few past forecasts to adjust this by yet.")
    .replace(/,? ?;? ?scored at the top anchor/, ", so it gets full marks")
    .replace(/(,|so this is) scored at the top\b/, (_, lead: string) => (lead === "," ? ", so it gets full marks" : "so it gets full marks"))
    .replace(/(,|so this is) scored at the bottom\b/, (_, lead: string) => (lead === "," ? ", so it gets no marks" : "so it gets no marks"))
    .replace(/(^|[\s(])-(?=\d[\d.]*%)/g, "$1\u2212");
}

/** A score's reason without its claim numbers ("[C10]", "(research C1, C8)"), which mean nothing away from the research they point into. */
export function withoutClaimMarks(text: string): string {
  return text.replace(/\s*\[C\d{1,4}\]/g, "").replace(/\s*\((?:research )?C\d{1,4}(?:(?:, | and )C\d{1,4})*\)/g, "");
}
