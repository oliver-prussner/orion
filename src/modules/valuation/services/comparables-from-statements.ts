import { countsForeignShares, ebitda, FOREIGN_SHARE_REASON, freeCashFlow, liquidFunds, mergeStatements, toDecimal, type CurrencyCode, type Decimal, type StatementInput } from "@/core/finance";
import type { ComparablesCompanyInput, ComparablesInputs } from "@/core/valuation/comparables-inputs";

/**
 * Builds the comparables snapshot from stored annual statements and the last
 * close of each company (issue #91). Figures come from the latest annual period
 * only; nothing is estimated. A peer without statements, a share count or a
 * price is listed as unavailable with the reason instead of being dropped.
 */

export interface CompanyData {
  securityId: string;
  /** e.g. "ASX:BHP". */
  label: string;
  statements: readonly (StatementInput & { provider?: string })[];
  close: { close: Decimal; date: string; currency: CurrencyCode } | null;
}

export type CompanyFigures = { ok: true; company: ComparablesCompanyInput } | { ok: false; reason: string };

const str = (d: Decimal | undefined | null) => (d === undefined || d === null ? null : d.toString());

export function companyFigures(data: Pick<CompanyData, "securityId" | "label" | "statements">): CompanyFigures {
  const annual = data.statements.filter((s) => s.periodLength === "annual");
  const latest = mergeStatements(annual).at(-1);
  if (!latest) return { ok: false, reason: "No annual statements stored." };
  const l = latest.lines;
  if (!l.diluted_shares || !l.diluted_shares.greaterThan(0)) return { ok: false, reason: `No share count in the ${latest.fiscalPeriod} statements.` };
  if (countsForeignShares(annual, latest.periodEnd)) return { ok: false, reason: FOREIGN_SHARE_REASON };
  const zero = toDecimal(0);
  const fcf = freeCashFlow(l);
  const providers = [...new Set(annual.filter((s) => s.periodEnd === latest.periodEnd).map((s) => s.provider).filter(Boolean))];
  return {
    ok: true,
    company: {
      companyId: data.securityId,
      label: data.label,
      fiscalPeriod: latest.fiscalPeriod,
      periodEnd: latest.periodEnd,
      months: 12,
      currency: latest.currency,
      unit: "1",
      sharesOutstanding: l.diluted_shares.toString(),
      debt: (l.current_debt ?? zero).plus(l.long_term_debt ?? zero).plus(l.finance_leases ?? zero).toString(),
      cash: (liquidFunds(l) ?? zero).toString(),
      ...(l.other_equity_claims ? { otherClaims: l.other_equity_claims.toString() } : {}),
      revenue: str(l.revenue),
      ebitda: str(ebitda(l)),
      ebit: str(l.operating_income),
      netIncome: str(l.net_income),
      bookEquity: str(l.shareholders_equity),
      freeCashFlow: str(fcf),
      source: `${providers.join(", ") || "stored statements"} ${latest.fiscalPeriod}`.slice(0, 200),
    },
  };
}

export function buildComparablesInputs(
  target: CompanyData,
  peers: readonly (CompanyData & { reason: string })[],
): { inputs: ComparablesInputs } | { error: string } {
  const t = companyFigures(target);
  if (!t.ok) return { error: `${target.label}: ${t.reason}` };
  const usable: ComparablesInputs["peers"] = [];
  const unavailable: ComparablesInputs["unavailable"] = [];
  for (const peer of peers) {
    const f = companyFigures(peer);
    if (!f.ok) unavailable.push({ label: peer.label, reason: f.reason });
    else if (!peer.close) unavailable.push({ label: peer.label, reason: "No stored price." });
    else usable.push({ ...f.company, price: peer.close.close.toString(), priceCurrency: peer.close.currency, priceDate: peer.close.date, reason: peer.reason });
  }
  return {
    inputs: {
      format: 1,
      target: {
        ...t.company,
        price: target.close ? target.close.close.toString() : null,
        priceCurrency: target.close ? target.close.currency : null,
        priceDate: target.close ? target.close.date : null,
      },
      peers: usable,
      unavailable,
    },
  };
}
