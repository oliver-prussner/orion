import { toDecimal, type Decimal, type DecimalInput } from "../decimal";
import { ValuationError } from "./errors";

/**
 * Valuation methods for explorers and early-stage companies (Stage C, issue
 * #198; PRODUCT_SPEC §19), for companies whose cash flows cannot be forecast
 * well enough for a DCF. Pure maths; every input is ollie's judgement or a
 * reported figure, entered with its source elsewhere.
 *
 * Risked net asset value: each project's value (its own NPV, after its build
 * cost, for the company's share) is multiplied by ollie's chance that it is
 * developed. Cash is added and debt and the present value of corporate costs
 * are taken off. Projects that still need funding are paid for by a raise: the
 * raise adds its cash to the company but issues new shares at the issue price,
 * so the value per share is
 *   (risked assets + cash - debt - corporate costs + raise) / (shares + raise / issue price).
 * A raise below the value per share takes value from existing holders; one
 * above it adds value.
 *
 * EV per resource unit: what the market pays per unit of resource (ounce,
 * tonne, pound), and the value per share a peer multiple implies.
 *
 * Amounts are whole currency units in one currency; the caller converts first.
 */

const ZERO = toDecimal(0);
const ONE = toDecimal(1);

export interface ExplorerAsset {
  readonly name: string;
  /** Value of the project if it is developed, for the company's share, after its own build cost. May be negative. */
  readonly unriskedValue: DecimalInput;
  /** ollie's chance that the project is developed, from 0 to 1. */
  readonly probability: DecimalInput;
}

export interface RiskedNavInputs {
  readonly assets: readonly ExplorerAsset[];
  readonly cash: DecimalInput;
  readonly debt: DecimalInput;
  /** Present value of head office and other costs not in any project. */
  readonly corporateCosts: DecimalInput;
  readonly sharesOnIssue: DecimalInput;
  /** Cash still to raise to fund the projects; zero when funded. */
  readonly fundingNeeded: DecimalInput;
  /** Price per share the raise is assumed at; needed when funding is needed. */
  readonly issuePrice?: DecimalInput;
}

export interface RiskedAsset {
  readonly name: string;
  readonly unriskedValue: Decimal;
  readonly probability: Decimal;
  readonly riskedValue: Decimal;
}

export interface RiskedNav {
  readonly assets: readonly RiskedAsset[];
  readonly riskedAssetValue: Decimal;
  /** Risked assets plus cash, less debt and corporate costs, before any raise. */
  readonly netAssetValue: Decimal;
  /** Value per share before the raise (the funding gap ignored). */
  readonly valuePerShareBeforeRaise: Decimal;
  readonly newShares: Decimal;
  /** New shares as a fraction of the shares on issue after the raise. */
  readonly dilution: Decimal;
  /** Value per share after the raise; the figure to compare with the price. */
  readonly valuePerShare: Decimal;
}

function nonNegative(value: DecimalInput, label: string): Decimal {
  const d = toDecimal(value);
  if (d.isNegative()) throw new ValuationError(`${label} cannot be negative.`);
  return d;
}

export function riskedNav(inputs: RiskedNavInputs): RiskedNav {
  if (inputs.assets.length === 0) throw new ValuationError("Add at least one project.");
  const assets = inputs.assets.map((a): RiskedAsset => {
    if (a.name.trim().length === 0) throw new ValuationError("Every project needs a name.");
    const probability = toDecimal(a.probability);
    if (probability.isNegative() || probability.greaterThan(ONE)) throw new ValuationError(`The chance for ${a.name} must be from 0% to 100%.`);
    const unriskedValue = toDecimal(a.unriskedValue);
    return { name: a.name, unriskedValue, probability, riskedValue: unriskedValue.times(probability) };
  });
  const cash = nonNegative(inputs.cash, "Cash");
  const debt = nonNegative(inputs.debt, "Debt");
  const corporateCosts = nonNegative(inputs.corporateCosts, "Corporate costs");
  const funding = nonNegative(inputs.fundingNeeded, "Funding needed");
  const shares = toDecimal(inputs.sharesOnIssue);
  if (!shares.greaterThan(0)) throw new ValuationError("Shares on issue must be above zero.");

  const riskedAssetValue = assets.reduce((s, a) => s.plus(a.riskedValue), ZERO);
  const netAssetValue = riskedAssetValue.plus(cash).minus(debt).minus(corporateCosts);

  let newShares = ZERO;
  if (funding.greaterThan(0)) {
    if (inputs.issuePrice === undefined) throw new ValuationError("Give the price the raise is assumed at.");
    const issuePrice = toDecimal(inputs.issuePrice);
    if (!issuePrice.greaterThan(0)) throw new ValuationError("The raise price must be above zero.");
    newShares = funding.dividedBy(issuePrice);
  }
  const sharesAfter = shares.plus(newShares);
  return {
    assets,
    riskedAssetValue,
    netAssetValue,
    valuePerShareBeforeRaise: netAssetValue.dividedBy(shares),
    newShares,
    dilution: newShares.dividedBy(sharesAfter),
    valuePerShare: netAssetValue.plus(funding).dividedBy(sharesAfter),
  };
}

export interface ResourceMultipleInputs {
  readonly price: DecimalInput;
  readonly sharesOnIssue: DecimalInput;
  readonly cash: DecimalInput;
  readonly debt: DecimalInput;
  /** Resource attributable to the company, in its unit (e.g. ounces). */
  readonly resourceUnits: DecimalInput;
}

export interface ResourceMultiple {
  readonly marketValue: Decimal;
  readonly enterpriseValue: Decimal;
  /** Enterprise value per unit of resource. */
  readonly evPerUnit: Decimal;
}

/** What the market pays per unit of resource now. */
export function evPerResourceUnit(inputs: ResourceMultipleInputs): ResourceMultiple {
  const price = toDecimal(inputs.price);
  if (!price.greaterThan(0)) throw new ValuationError("Price must be above zero.");
  const shares = toDecimal(inputs.sharesOnIssue);
  if (!shares.greaterThan(0)) throw new ValuationError("Shares on issue must be above zero.");
  const units = toDecimal(inputs.resourceUnits);
  if (!units.greaterThan(0)) throw new ValuationError("The resource must be above zero.");
  const marketValue = price.times(shares);
  const enterpriseValue = marketValue.minus(nonNegative(inputs.cash, "Cash")).plus(nonNegative(inputs.debt, "Debt"));
  return { marketValue, enterpriseValue, evPerUnit: enterpriseValue.dividedBy(units) };
}

/** Value per share if the company were priced at a peer EV per resource unit. */
export function valueFromResourceMultiple(input: Omit<ResourceMultipleInputs, "price"> & { readonly peerEvPerUnit: DecimalInput }): Decimal {
  const shares = toDecimal(input.sharesOnIssue);
  if (!shares.greaterThan(0)) throw new ValuationError("Shares on issue must be above zero.");
  const units = toDecimal(input.resourceUnits);
  if (!units.greaterThan(0)) throw new ValuationError("The resource must be above zero.");
  const peer = nonNegative(input.peerEvPerUnit, "The peer value per unit");
  const equity = peer.times(units).plus(nonNegative(input.cash, "Cash")).minus(nonNegative(input.debt, "Debt"));
  return equity.dividedBy(shares);
}

export interface ExplorerScenarios {
  /** Every project fails: what is left is cash less debt and costs, after the raise. */
  readonly bear: RiskedNav;
  /** ollie's chances. */
  readonly base: RiskedNav;
  /** Every project is developed. */
  readonly bull: RiskedNav;
}

/**
 * Bear, base and bull for an explorer from one set of projects: the bear case
 * sets every chance to 0, the bull case to 1, and the base case uses ollie's
 * chances. A project worth less than nothing (a clean-up liability) is kept at
 * its full cost in every case, since failing does not remove it.
 */
export function explorerScenarios(inputs: RiskedNavInputs): ExplorerScenarios {
  const at = (chance: "0" | "1") =>
    riskedNav({
      ...inputs,
      assets: inputs.assets.map((a) => ({ ...a, probability: toDecimal(a.unriskedValue).isNegative() ? a.probability : chance })),
    });
  return { bear: at("0"), base: riskedNav(inputs), bull: at("1") };
}
