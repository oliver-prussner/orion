import type { CashFlowReport } from "@/core/db/repositories/cash-flows";
import { cashRunway, dilutionEstimate, raiseNeeded, STANDARD_RAISE, toDecimal, type Decimal } from "@/core/finance";
import type { FormValues } from "./form-inputs";

/**
 * Starts the explorer valuation form (issue #198) from the latest quarterly
 * cash flow report (Appendix 4C or 5B) ollie saved on the research page: cash,
 * shares on issue and where they come from, plus the cash still to raise and
 * the raise price under Orion's standard raise (`STANDARD_RAISE`). Amounts go
 * in millions, the form's default unit. Every value stays editable.
 */
export interface ExplorerPrefill {
  readonly values: FormValues;
  /** What was filled and from where, kept with the saved version. */
  readonly snapshot: Record<string, unknown>;
}

const MILLION = toDecimal(1_000_000);
const millions = (d: Decimal) => d.dividedBy(MILLION).toDecimalPlaces(6).toString();

export function explorerPrefillFromCashFlows(report: CashFlowReport, close: { close: Decimal; currency: string; date: string } | null): ExplorerPrefill {
  const runway = cashRunway(report);
  const raise = raiseNeeded(runway, STANDARD_RAISE.targetQuarters);
  const values: FormValues = {
    unit: "1000000",
    currency: report.currency,
    cash: millions(report.cash),
    fundingNeeded: millions(raise),
    balanceSource: `Appendix ${report.form}, quarter ended ${report.quarterEnded}: ${report.sourceDescription}`.slice(0, 500),
  };
  if (report.sharesOnIssue) values.sharesOnIssue = report.sharesOnIssue.toString();
  let issuePrice: string | null = null;
  if (raise.greaterThan(0) && report.sharesOnIssue && close && close.currency === report.currency) {
    issuePrice = dilutionEstimate({ raise, price: close.close, discount: STANDARD_RAISE.discount, sharesOnIssue: report.sharesOnIssue }).issuePrice.toDecimalPlaces(4).toString();
    values.issuePrice = issuePrice;
  }
  return {
    values,
    snapshot: {
      cashFlowReport: {
        id: report.id,
        form: report.form,
        quarterEnded: report.quarterEnded,
        currency: report.currency,
        cash: report.cash.toString(),
        burn: runway.burn.toString(),
        unusedFacilities: report.unusedFacilities.toString(),
        source: report.sourceDescription,
      },
      raise: {
        amount: raise.toString(),
        targetQuarters: STANDARD_RAISE.targetQuarters,
        discount: STANDARD_RAISE.discount.toString(),
        issuePrice,
        priceUsed: issuePrice && close ? { close: close.close.toString(), date: close.date } : null,
      },
    },
  };
}
