import { investmentPolicyRepository } from "@/core/db/repositories/investment-policy";
import { sectorsRepository } from "@/core/db/repositories/sectors";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { capitalGainsSummary, checkPolicy, Decimal, groupDigits, priceText, saleEffect, switchHurdle, toDecimal, type PlainDate, type PolicyRuleResult, type SaleEffect } from "@/core/finance";
import { holdingCorrelations } from "./correlations";
import { expectedReturnsNow, RANKING_YEARS } from "./expected-returns";
import { RULE_LABELS } from "./policy-rules";
import { fitPositions } from "./purchase-fit";
import { portfolioSnapshot, type PortfolioDatabase, type PortfolioSnapshot } from "./snapshot";

/**
 * "What if I sell this?" (D-201): the gain, the tax, what waiting would save
 * and what the sale does to the limits. Shared by the portfolio page and the
 * Claude connector. Read only.
 */

export interface SaleLimits {
  readonly before: readonly PolicyRuleResult[];
  readonly after: readonly PolicyRuleResult[];
  /** True while ollie has not saved limits and Orion's suggested ones are used. */
  readonly suggested: boolean;
}

export type SaleCheck =
  | { readonly status: "not-held" }
  | { readonly status: "no-price" }
  | { readonly status: "too-many"; readonly held: Decimal; readonly account: string }
  | {
      readonly status: "checked";
      readonly currency: string;
      readonly account: string;
      /** Other accounts that hold it too: each account sells its own oldest shares. */
      readonly otherAccounts: readonly string[];
      readonly priceDate: PlainDate | null;
      readonly effect: SaleEffect;
      /** ollie's marginal tax rate, percent; null when not saved. */
      readonly taxRatePercent: Decimal | null;
      /** Null when the accounts use different currencies, or nothing else is held. */
      readonly limits: SaleLimits | null;
      /** Expected yearly return of this holding from its latest valuation, as a fraction; null without one. */
      readonly expectedReturn: Decimal | null;
      readonly requiredReturnPercent: Decimal | null;
      /** Holdings with no price, left out of the limits. */
      readonly unpriced: readonly string[];
      readonly skipped: readonly string[];
    };

/** What can be sold: every security held in a healthy account, by ticker. */
export async function sellableHoldings(db: PortfolioDatabase, userId: string, today: PlainDate) {
  const snapshot = await portfolioSnapshot(db, userId, today);
  const held = [...new Set(snapshot.accounts.flatMap((a) => (a.valuation?.holdings ?? []).filter((h) => h.quantity.greaterThan(0)).map((h) => h.securityId)))];
  return [...(await securityMasterRepository(db).findByIdsWithExchange(held)).values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
}

/** The gains and losses of the tax year so far, over every account in this currency. */
function taxYearSoFar(snapshot: PortfolioSnapshot, currency: string) {
  const gains = snapshot.accounts.filter((a) => a.account.baseCurrency === currency).flatMap((a) => a.ledger?.realisedGains ?? []);
  const summary = capitalGainsSummary({ asOf: snapshot.asOf, gains, parcels: [], unitValues: new Map() });
  const year = summary.years.find((y) => y.financialYear === summary.currentFinancialYear);
  const zero = toDecimal(0);
  return { discountableGains: year?.discountableGains ?? zero, otherGains: year?.otherGains ?? zero, losses: year ? year.losses.plus(year.lossesBroughtForward) : zero };
}

/** `units` null sells all that one account holds. */
export async function loadSaleCheck(db: PortfolioDatabase, userId: string, securityId: string, units: Decimal | null, today: PlainDate): Promise<SaleCheck> {
  const snapshot = await portfolioSnapshot(db, userId, today);
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  const held = healthy
    .flatMap((a) => (a.valuation?.holdings ?? []).filter((h) => h.securityId === securityId && h.quantity.greaterThan(0)).map((h) => ({ account: a, holding: h })))
    .sort((a, b) => b.holding.quantity.comparedTo(a.holding.quantity) || a.account.account.name.localeCompare(b.account.account.name));
  const first = held[0];
  if (!first) return { status: "not-held" };
  const { account, holding } = first;
  if (units?.greaterThan(holding.quantity)) return { status: "too-many", held: holding.quantity, account: account.account.name };
  if (!holding.marketValue?.greaterThan(0)) return { status: "no-price" };

  const currency = account.account.baseCurrency;
  const ids = [...new Set(healthy.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))];
  const [securities, sectors, policy, expected, together] = await Promise.all([
    securityMasterRepository(db).findByIdsWithExchange(ids),
    sectorsRepository(db, userId).forSecurities(ids),
    investmentPolicyRepository(db, userId).effective(),
    expectedReturnsNow(db, userId, ids, today),
    holdingCorrelations(db, ids, today),
  ]);
  const effect = saleEffect({
    units: units ?? holding.quantity,
    unitValue: holding.marketValue.dividedBy(holding.quantity),
    parcels: account.ledger!.parcels.filter((p) => p.securityId === securityId),
    asOf: today,
    year: taxYearSoFar(snapshot, currency),
  });

  const { positions, unpriced } = fitPositions(healthy, securities, sectors, expected);
  let toTake = effect.proceeds;
  const left = positions.flatMap((p) => {
    if (p.securityId !== securityId) return [p];
    const taken = Decimal.min(toTake, p.value);
    toTake = toTake.minus(taken);
    return p.value.greaterThan(taken) ? [{ ...p, value: p.value.minus(taken) }] : [];
  });
  const oneCurrency = new Set(healthy.map((a) => a.account.baseCurrency)).size === 1;
  return {
    status: "checked",
    currency,
    account: account.account.name,
    otherAccounts: held.slice(1).map((h) => h.account.account.name),
    priceDate: snapshot.closes.get(securityId)?.date ?? null,
    effect,
    taxRatePercent: policy.marginalTaxRatePercent,
    limits: oneCurrency && left.length > 0 ? { before: checkPolicy(policy, positions, together.groups), after: checkPolicy(policy, left, together.groups), suggested: policy.versionNumber === 0 } : null,
    expectedReturn: expected.get(securityId)?.expectedReturn ?? null,
    requiredReturnPercent: policy.requiredReturnPercent,
    unpriced,
    skipped: snapshot.accounts.filter((a) => a.problem).map((a) => a.account.name),
  };
}

/** Tax of selling everything held in each company today, as a share of its value, at ollie's own rate. Left out where it cannot be worked out. */
export function fullSaleTaxShares(snapshot: PortfolioSnapshot, taxRatePercent: Decimal | null): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  if (taxRatePercent === null) return out;
  const healthy = snapshot.accounts.filter((a) => !a.problem);
  for (const currency of new Set(healthy.map((a) => a.account.baseCurrency))) {
    const accounts = healthy.filter((a) => a.account.baseCurrency === currency);
    const year = taxYearSoFar(snapshot, currency);
    for (const id of new Set(accounts.flatMap((a) => (a.valuation?.holdings ?? []).map((h) => h.securityId)))) {
      const held = accounts.flatMap((a) => (a.valuation?.holdings ?? []).filter((h) => h.securityId === id));
      const units = held.reduce((s, h) => s.plus(h.quantity), toDecimal(0));
      const value = held.reduce<Decimal | null>((s, h) => (s === null || h.marketValue === null ? null : s.plus(h.marketValue)), toDecimal(0));
      if (!units.greaterThan(0) || !value?.greaterThan(0)) continue;
      // Everything goes, so it does not matter which account's shares count first.
      const { tax } = saleEffect({ units, unitValue: value.dividedBy(units), parcels: accounts.flatMap((a) => a.ledger!.parcels.filter((p) => p.securityId === id)), asOf: snapshot.asOf, year });
      if (tax) out.set(id, tax.addedToTaxableGains.times(taxRatePercent).dividedBy(100).dividedBy(value));
    }
  }
  return out;
}

type Checked = Extract<SaleCheck, { status: "checked" }>;

const percent = (v: Decimal) => `${v.toDecimalPlaces(1).toString()}%`;

/** Tax at ollie's own rate on an amount of taxable gain; null without a rate. */
const taxAt = (check: Checked, amount: Decimal) => (check.taxRatePercent === null ? null : amount.times(check.taxRatePercent).dividedBy(100));

/** Tax the sale adds, and how much less waiting would make it. Null without a saved rate, or from 1 July 2027. */
export function saleTax(check: Checked): { tax: Decimal | null; waitingSaves: Decimal | null } {
  const { tax, wait } = check.effect;
  return { tax: tax && taxAt(check, tax.addedToTaxableGains), waitingSaves: wait && taxAt(check, wait.lessTaxable) };
}

/** What the money must earn a year elsewhere to match keeping this, tax on the sale counted (D-202). Null without a valuation or a tax figure. */
export function saleHurdle(check: Checked): Decimal | null {
  const { tax } = saleTax(check);
  return check.expectedReturn === null || tax === null ? null : switchHurdle(check.expectedReturn, tax.dividedBy(check.effect.proceeds), RANKING_YEARS);
}

/** The answer in sentences. Arithmetic on ollie's own trades and limits, never a suggestion to sell. */
export function saleText(ticker: string, check: Checked, date: (d: PlainDate) => string = (d) => d): { headline: string; tax: string[]; wait: string[]; limits: string[] } {
  const { effect, currency } = check;
  const money = (v: Decimal) => priceText(v.toDecimalPlaces(0), currency, 0);
  const count = (v: Decimal) => groupDigits(v, v.decimalPlaces());
  const all = effect.units.equals(effect.unitsHeld);
  const headline = `Selling ${all ? "all " : ""}${count(effect.units)}${all ? "" : ` of ${count(effect.unitsHeld)}`} ${ticker} would bring in about ${money(effect.proceeds)}, a ${effect.gain.isNegative() ? "loss" : "gain"} of ${money(effect.gain.abs())}.`;

  const own = saleTax(check);
  const tax: string[] = [];
  const profit = effect.discountableGain.plus(effect.undiscountedGain);
  if (profit.greaterThan(0))
    tax.push(
      effect.undiscountedGain.isZero()
        ? "Every share with a gain is past 12 months, so only half of the gain is taxed."
        : effect.discountableGain.isZero()
          ? "No share with a gain is past 12 months, so all of the gain is taxed."
          : `${money(effect.discountableGain)} of gain is on shares past 12 months, so half of it is taxed. ${money(effect.undiscountedGain)} is on newer shares, and all of that is.`,
    );
  if (effect.tax === null) tax.push("New capital gains rules apply to sales from 1 July 2027, and Orion does not work out the tax under them yet. Check it with your accountant.");
  else {
    const { addedToTaxableGains: added, extraLossToCarry, lossesUsed } = effect.tax;
    if (lossesUsed.greaterThan(0)) tax.push(`Losses you already have cover ${money(lossesUsed)} of it.`);
    if (added.isNegative()) tax.push(`The loss takes ${money(added.abs())} off this tax year's taxable gains${own.tax ? `, about ${money(own.tax.abs())} less tax at your ${percent(check.taxRatePercent!)} rate` : ""}.`);
    else if (added.greaterThan(0)) tax.push(`It adds ${money(added)} to this tax year's taxable gains${own.tax ? `: about ${money(own.tax)} of tax at your ${percent(check.taxRatePercent!)} rate, or ${percent(own.tax.dividedBy(effect.proceeds).times(100))} of the sale` : ""}.`);
    else tax.push("It adds nothing to this tax year's taxable gains.");
    if (extraLossToCarry.greaterThan(0)) tax.push(`${money(extraLossToCarry)} of loss is left to use against later gains.`);
  }

  const wait: string[] = [];
  if (effect.wait) {
    const w = effect.wait;
    wait.push(
      `From ${date(w.until)}, ${w.days} ${w.days === 1 ? "day" : "days"} away, ${money(w.lessTaxable)} less of it would be taxed at the same price${own.waitingSaves ? `: about ${money(own.waitingSaves)} less tax. That is ${percent(own.waitingSaves.dividedBy(effect.proceeds).times(100))} of the sale, so a bigger fall in the price than about that would undo it` : ""}.`,
    );
    if (w.nextTaxYear) wait.push("That is also in a later tax year, so the tax is due later.");
    if (w.underNewRules) wait.push("The half discount stays for what the shares gain up to 30 June 2027. What they gain after that is taxed by the new rules, which allow for inflation instead and charge at least 30%.");
  }

  const limits: string[] = [];
  for (const after of check.limits?.after ?? []) {
    const before = check.limits!.before.find((r) => r.rule === after.rule);
    if (!before || (before.status === after.status && after.status !== "breaks")) continue;
    const share = after.actualPercent ? ` (${percent(after.actualPercent)}, limit ${percent(after.limitPercent)})` : "";
    const gone = before.offenders.filter((o) => !after.offenders.includes(o));
    const added = after.offenders.filter((o) => !before.offenders.includes(o));
    if (before.status === "breaks" && after.status !== "breaks") limits.push(`${RULE_LABELS[after.rule]}: back within your limit${share}.`);
    else if (after.status === "breaks" && before.status !== "breaks") limits.push(`${RULE_LABELS[after.rule]}: ${after.offenders.join(", ")} would go over your limit${share}, because what is left is smaller.`);
    else if (after.status === "breaks") limits.push(`${RULE_LABELS[after.rule]}: still over${share}, ${after.offenders.join(", ")}.${gone.length > 0 && after.rule !== "max_speculative" ? ` ${gone.join(", ")} would be back within it.` : ""}${added.length > 0 ? ` ${added.join(", ")} would join.` : ""}`);
  }
  if (check.limits && limits.length === 0) limits.push("It changes none of your limits: nothing goes over, and nothing comes back within.");
  return { headline, tax, wait, limits };
}
