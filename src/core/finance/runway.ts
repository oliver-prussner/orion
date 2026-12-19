import { toDecimal, type Decimal } from "./decimal";

/**
 * Cash runway and dilution (Stage C, issue #198; PRODUCT_SPEC §19). Pure.
 *
 * For explorers and early-stage companies, whose quarterly cash flow reports
 * (ASX Appendix 4C and 5B) matter more than a DCF. Figures are for one quarter
 * in the report's currency; outflows are negative, as in the reports.
 */

const ZERO = toDecimal(0);
const ONE = toDecimal(1);

export class RunwayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RunwayError";
  }
}

export interface QuarterCashFlows {
  /** Cash at the end of the quarter. */
  readonly cash: Decimal;
  /** Net cash from operating activities for the quarter (negative when burning). */
  readonly operating: Decimal;
  /** Net cash from investing activities for the quarter (exploration and capital spend, usually negative). */
  readonly investing: Decimal;
  /** Unused finance facilities available at the end of the quarter; zero when none. */
  readonly unusedFacilities?: Decimal;
}

export interface Runway {
  /** Cash used in the quarter by operating and investing together; zero when the company generated cash. */
  readonly burn: Decimal;
  /** Cash plus unused facilities. */
  readonly funding: Decimal;
  /** Quarters the funding lasts at this burn; null when there is no burn. */
  readonly quarters: Decimal | null;
}

/** Quarters of funding at the latest quarter's burn, as section 8 of the Appendix 4C and 5B works it out. */
export function cashRunway(q: QuarterCashFlows): Runway {
  if (q.cash.isNegative()) throw new RunwayError("Cash at the end of the quarter cannot be negative.");
  const facilities = q.unusedFacilities ?? ZERO;
  if (facilities.isNegative()) throw new RunwayError("Unused facilities cannot be negative.");
  const net = q.operating.plus(q.investing);
  const burn = net.isNegative() ? net.negated() : ZERO;
  const funding = q.cash.plus(facilities);
  return { burn, funding, quarters: burn.isZero() ? null : funding.dividedBy(burn) };
}

/** Average burn over several quarters (smooths a lumpy quarter); zero when they generated cash overall. */
export function averageBurn(quarters: readonly Pick<QuarterCashFlows, "operating" | "investing">[]): Decimal {
  if (quarters.length === 0) throw new RunwayError("Add at least one quarter.");
  const net = quarters.reduce((s, q) => s.plus(q.operating).plus(q.investing), ZERO).dividedBy(quarters.length);
  return net.isNegative() ? net.negated() : ZERO;
}

/**
 * Orion's standard raise assumption for an early-stage company: enough cash to
 * fund four more quarters at the latest burn, placed at a 15% discount to the
 * share price (a common ASX placement discount). Shown wherever it is used.
 */
export const STANDARD_RAISE = { targetQuarters: 4, discount: toDecimal("0.15") } as const;

export interface DilutionInput {
  /** Amount the company raises, in the report's currency. */
  readonly raise: Decimal;
  /** Current share price, same currency. */
  readonly price: Decimal;
  /** Discount to the price for the placement, as a fraction (0.15 = 15%). */
  readonly discount: Decimal;
  readonly sharesOnIssue: Decimal;
}

export interface Dilution {
  readonly issuePrice: Decimal;
  readonly newShares: Decimal;
  /** New shares as a fraction of the shares on issue after the raise. */
  readonly dilution: Decimal;
}

/** Shares a raise would issue at a discount to the price, and the share of the company existing holders give up. */
export function dilutionEstimate(input: DilutionInput): Dilution {
  if (input.raise.isNegative()) throw new RunwayError("The raise cannot be negative.");
  if (!input.price.greaterThan(0)) throw new RunwayError("The share price must be above zero.");
  if (input.discount.isNegative() || !input.discount.lessThan(1)) throw new RunwayError("The discount must be from 0% to below 100%.");
  if (!input.sharesOnIssue.greaterThan(0)) throw new RunwayError("Shares on issue must be above zero.");
  const issuePrice = input.price.times(ONE.minus(input.discount));
  const newShares = input.raise.dividedBy(issuePrice);
  return { issuePrice, newShares, dilution: newShares.dividedBy(input.sharesOnIssue.plus(newShares)) };
}

/** Cash to raise so funding covers `targetQuarters` of burn; zero when it already does. */
export function raiseNeeded(runway: Runway, targetQuarters: number): Decimal {
  if (!Number.isInteger(targetQuarters) || targetQuarters < 1 || targetQuarters > 40) throw new RunwayError("Target quarters must be a whole number from 1 to 40.");
  const shortfall = runway.burn.times(targetQuarters).minus(runway.funding);
  return shortfall.isNegative() ? ZERO : shortfall;
}
