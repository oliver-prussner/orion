import { COMPARABLE_MULTIPLES, companyMultiples, MULTIPLE_LABELS, toDecimal, valueByComparables, type ComparablePeer, type Decimal, type DecimalInput, type PeerExclusionReason, type PlainDate } from "@/core/finance";
import type { ComparablesCompanyInput, ComparablesInputs } from "@/core/valuation/comparables-inputs";
import { debtMayBeMissing, debtOf, freeCashOf, type FactSheet, type FactSheetResult } from "./fact-sheet";

/**
 * What a US company would be worth on its peers' multiples (D-193): the
 * comparables method Orion already has (`valueByComparables`), fed with SEC
 * figures and closes read when asked. Stored only when Claude saves the
 * comparison with a reason for each peer (D-199). A cross-check on a value,
 * never the value: it says what the market pays for similar companies, and the
 * market can be wrong about all of them at once.
 */

const MILLION = 1_000_000;

export interface DatedClose {
  readonly close: Decimal;
  readonly on: PlainDate;
}

type Usable = { readonly company: ComparablePeer; readonly warnings: readonly string[]; readonly salesGrowth: Decimal | null; readonly on: PlainDate };

/** A company's figures for the comparables method, or why it can't be used. */
function usable(sheet: FactSheetResult, close: DatedClose | undefined): Usable | { readonly problem: string } {
  if ("problem" in sheet) return { problem: sheet.problem };
  const problem = whyNot(sheet, close);
  if (problem) return { problem };
  const { facts } = sheet;
  const at = (code: string) => facts.lines.get(code)?.value ?? null;
  const millions = (v: Decimal | null | undefined) => v?.dividedBy(MILLION) ?? null;
  const found = debtOf(facts.lines, facts.shortLoans);
  // Without all its debt a company's whole price is too low, so what rests on it is left out.
  const missing = debtMayBeMissing(facts);
  const whole = <T>(v: T) => (missing ? null : v);
  const [operating, depreciation] = [at("operating_income"), at("depreciation_amortization")];
  const [last, before] = [facts.years[0]?.lines.get("revenue")?.value, facts.years[1]?.lines.get("revenue")?.value];
  return {
    on: close!.on,
    salesGrowth: last && before?.greaterThan(0) ? last.dividedBy(before).minus(1) : null,
    warnings: [
      ...(missing ? ["Some of its debt was not found, so only its price to profit, book value and free cash flow are used."] : found === null ? ["No debt was found and none seems owed: taken as none."] : found.partly ? ["Only the debt due soon or only the later debt was found."] : []),
      ...(at("cash") === null ? ["No cash was found: taken as none."] : []),
      ...(sheet.figuresBehind ? [`SEC's figures end on ${facts.balanceDay}, before its newest report.`] : []),
      ...(facts.restated ? ["Last year was restated since, so the twelve months mix two bases."] : []),
      ...(at("impairment")?.greaterThan(0) ? ["There was a write-down in the twelve months, which can lower its profit."] : []),
      ...(facts.propertyTrust ? ["A property trust: its profit is after depreciation that is often not a real cost."] : []),
    ],
    company: {
      companyId: sheet.security,
      periodEnd: facts.balanceDay,
      months: 12,
      currency: "USD",
      unit: MILLION,
      sharesOutstanding: sheet.cover!.total,
      debt: millions(found?.debt) ?? 0,
      cash: (at("cash")?.plus(at("short_term_investments") ?? 0) ?? at("short_term_investments"))?.dividedBy(MILLION) ?? 0,
      otherClaims: (facts.debtHoldsLeases ? null : millions(at("finance_leases")))?.plus(millions(facts.otherClaims) ?? 0) ?? millions(facts.otherClaims) ?? 0,
      revenue: whole(millions(at("revenue"))),
      ebit: whole(millions(operating)),
      ebitda: whole(operating && depreciation ? millions(operating.plus(depreciation)) : null),
      netIncome: millions(at("net_income")),
      bookEquity: millions(at("shareholders_equity")),
      freeCashFlow: millions(freeCashOf(facts.lines)),
      price: close!.close,
      priceCurrency: "USD",
    },
  };
}

function whyNot({ facts, cover, newest, old }: FactSheet, close: DatedClose | undefined): string | null {
  if (!close) return "No close was found.";
  if (!cover) return "No share count was found.";
  if (/^(20|40)-F/.test(newest.form)) return "A foreign company: one US-listed share can stand for several of its shares, or for part of one.";
  if (facts.currency !== "USD") return `It reports in ${facts.currency}, not US dollars.`;
  if (facts.deposits) return "A bank: compare it on equity and the return it earns, not on these multiples.";
  if (!facts.from) return "SEC has no twelve months of figures for it.";
  if (old) return "No report for over four months.";
  return null;
}

const excluded = (r: PeerExclusionReason) =>
  r.kind === "fiscal-year-end-gap" ? `Its figures end ${r.months} months from the company's.` : r.kind === "not-12-months" ? "Its figures do not cover twelve months." : `It is priced in ${r.priceCurrency} and reports in ${r.reportingCurrency}.`;

function gather(target: string, peers: readonly string[], sheets: readonly FactSheetResult[], closes: ReadonlyMap<string, DatedClose>) {
  const read = new Map(sheets.map((s) => [s.security, usable(s, closes.get(s.security))]));
  const own = read.get(target);
  if (!own || "problem" in own) return { problem: `${target} can't be compared: ${own?.problem ?? "it was not read."}` };
  const left: { security: string; why: string }[] = [];
  const used: Usable[] = [];
  for (const p of peers) {
    const r = read.get(p);
    if (r && !("problem" in r)) used.push(r);
    else left.push({ security: p, why: r?.problem ?? "It was not read." });
  }
  return { own, used, left };
}

const text = (v: DecimalInput | null | undefined) => (v === null || v === undefined ? null : toDecimal(v).toString());

/** The same comparison as the "Peers" screen stores one: every figure, price and reason, so it can be worked out again. */
export function peerSnapshot(target: { readonly security: string; readonly id: string }, peers: readonly { readonly security: string; readonly reason: string }[], sheets: readonly FactSheetResult[], closes: ReadonlyMap<string, DatedClose>): { readonly inputs: ComparablesInputs } | { readonly problem: string } {
  const read = gather(target.security, peers.map((p) => p.security), sheets, closes);
  if ("problem" in read) return { problem: read.problem! };
  const figures = ({ company: c }: Usable, id: string): ComparablesCompanyInput => ({
    companyId: id, label: c.companyId, fiscalPeriod: `to ${c.periodEnd}`, periodEnd: c.periodEnd, months: c.months, currency: c.currency, unit: text(c.unit)!,
    sharesOutstanding: text(c.sharesOutstanding)!, debt: text(c.debt)!, cash: text(c.cash)!, otherClaims: text(c.otherClaims) ?? "0",
    revenue: text(c.revenue), ebitda: text(c.ebitda), ebit: text(c.ebit), netIncome: text(c.netIncome), bookEquity: text(c.bookEquity), freeCashFlow: text(c.freeCashFlow),
    source: "SEC, twelve months",
  });
  const price = (u: Usable) => ({ price: text(u.company.price)!, priceCurrency: u.company.priceCurrency, priceDate: u.on });
  const reasons = new Map(peers.map((p) => [p.security, p.reason]));
  return {
    inputs: {
      format: 1,
      madeBy: "claude",
      target: { ...figures(read.own, target.id), ...price(read.own) },
      peers: read.used.map((u) => ({ ...figures(u, u.company.companyId), ...price(u), reason: reasons.get(u.company.companyId)! })),
      unavailable: read.left.map((l) => ({ label: l.security, reason: l.why.slice(0, 300) })),
    },
  };
}

/** The comparison as Claude reads it: money a share in US dollars, multiples to one decimal. */
export function peerCheck(target: string, peers: readonly string[], sheets: readonly FactSheetResult[], closes: ReadonlyMap<string, DatedClose>) {
  const read = gather(target, peers, sheets, closes);
  if ("problem" in read) return { problem: read.problem! };
  const { own, used, left } = read;
  const result = valueByComparables(own.company, used.map((u) => u.company));
  for (const e of result.excludedPeers) left.push({ security: e.companyId, why: excluded(e.reason) });
  const row = (u: Usable) => {
    const m = companyMultiples(u.company, u.company.price);
    return {
      security: u.company.companyId,
      close: `US$${String(u.company.price)} on ${u.on}`,
      figuresTo: u.company.periodEnd,
      salesGrowthLastYear: u.salesGrowth ? `${u.salesGrowth.times(100).toFixed(1)}%` : null,
      operatingMargin: u.company.ebit != null && u.company.revenue ? `${toDecimal(u.company.ebit).dividedBy(u.company.revenue).times(100).toFixed(1)}%` : null,
      multiples: Object.fromEntries(COMPARABLE_MULTIPLES.map((k) => [MULTIPLE_LABELS[k], m[k].value?.toFixed(1) ?? m[k].reason])),
      ...(u.warnings.length > 0 ? { warnings: u.warnings } : {}),
    };
  };
  const included = new Set(result.includedPeers);
  return {
    company: row(own),
    peers: used.filter((u) => included.has(u.company.companyId)).map(row),
    leftOut: left,
    worthOnPeersMultiples: result.implied.map((i) => {
      const s = result.statistics.find((x) => x.multiple === i.multiple)!;
      return {
        multiple: MULTIPLE_LABELS[i.multiple],
        peersMedian: s.median?.toFixed(1) ?? null,
        peersUsed: s.count,
        ...(s.outliers.length > 0 ? { outliersLeftOut: s.outliers.map((o) => `${o.companyId} at ${o.value.toFixed(1)}`) } : {}),
        ...(i.mid ? { low: i.low!.toFixed(2), middle: i.mid.toFixed(2), high: i.high!.toFixed(2) } : { none: i.reason }),
        ...(i.premiumToMedian ? { companyAgainstMedian: `${i.premiumToMedian.isNegative() ? "" : "+"}${i.premiumToMedian.times(100).toFixed(0)}%` } : {}),
      };
    }),
    range: result.range ? { low: result.range.low.toFixed(2), middle: result.range.mid.toFixed(2), high: result.range.high.toFixed(2), multiplesUsed: result.range.multiplesUsed } : null,
  };
}
