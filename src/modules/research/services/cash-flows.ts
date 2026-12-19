import { z } from "zod";
import type { CashFlowReport, CashFlowReportInput } from "@/core/db/repositories/cash-flows";
import type { OrionEvent } from "@/core/db/repositories/events";
import { addDays, averageBurn, cashRunway, currency, dilutionEstimate, plainDate, raiseNeeded, STANDARD_RAISE, toDecimal, type Decimal, type Dilution, type PlainDate, type Runway } from "@/core/finance";

/**
 * Cash runway and dilution on the security research page (issue #198): the
 * entry form's validation and the figures shown from the saved reports.
 */

/** Assumptions behind the dilution estimate, stated beside it. */
/** The raise assumption, shared with the explorer valuation form. */
export const RAISE_ASSUMPTIONS = STANDARD_RAISE;

const amount = (label: string, signed: boolean) =>
  z
    .string()
    .trim()
    .regex(signed ? /^-?\d+(\.\d+)?$/ : /^\d+(\.\d+)?$/, `${label} must be a plain number${signed ? " (negative for an outflow)" : ""}, with no $ or commas.`);
const optionalAmount = (label: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(amount(label, true).optional());

const CashFlowForm = z.object({
  securityId: z.uuid(),
  form: z.enum(["4C", "5B"], { message: "Choose Appendix 4C or 5B." }),
  quarterEnded: z.iso.date({ message: "Enter the quarter's end date." }),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a three-letter currency code such as AUD."),
  unit: z.enum(["1", "1000"], { message: "Say whether figures are in dollars or thousands." }),
  cash: amount("Cash at the end of the quarter", false),
  operating: amount("Net operating cash flow", true),
  investing: amount("Net investing cash flow", true),
  financing: optionalAmount("Net financing cash flow"),
  unusedFacilities: optionalAmount("Unused finance facilities"),
  sharesOnIssue: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined))
    .pipe(z.string().regex(/^\d+$/, "Shares on issue must be a whole number with no commas.").optional()),
  sourceDescription: z.string().trim().min(1, "Say where the figures come from.").max(500, "Keep the source to 500 characters."),
  sourceUrl: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .pipe(z.string().startsWith("https://", "The link must start with https://.").max(2000).nullable()),
});

export class CashFlowFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CashFlowFormError";
  }
}

/** Validates the entry form; amounts typed in thousands are stored in whole units. */
export function parseCashFlowForm(form: FormData): CashFlowReportInput {
  const parsed = CashFlowForm.safeParse(Object.fromEntries([...form].filter(([k]) => !k.startsWith("$"))));
  if (!parsed.success) throw new CashFlowFormError(parsed.error.issues[0]?.message ?? "Check the form.");
  const f = parsed.data;
  const unit = toDecimal(f.unit);
  const scaled = (v: string) => toDecimal(v).times(unit);
  const facilities = f.unusedFacilities ? scaled(f.unusedFacilities) : toDecimal(0);
  if (facilities.isNegative()) throw new CashFlowFormError("Unused finance facilities cannot be negative.");
  let code;
  try {
    code = currency(f.currency);
  } catch {
    throw new CashFlowFormError(`Unknown currency ${f.currency}.`);
  }
  return {
    securityId: f.securityId,
    form: f.form,
    quarterEnded: plainDate(f.quarterEnded),
    currency: code,
    cash: scaled(f.cash),
    operating: scaled(f.operating),
    investing: scaled(f.investing),
    financing: f.financing ? scaled(f.financing) : null,
    unusedFacilities: facilities,
    sharesOnIssue: f.sharesOnIssue ? toDecimal(f.sharesOnIssue) : null,
    sourceDescription: f.sourceDescription,
    sourceUrl: f.sourceUrl,
  };
}

export interface RunwayView {
  readonly latest: CashFlowReport;
  readonly runway: Runway;
  /** Average burn over up to the last four quarters, and runway at that burn. */
  readonly averageBurn: Decimal;
  readonly averageQuarters: Decimal | null;
  readonly quartersAveraged: number;
  readonly raise: Decimal;
  /** Null without shares on issue, a raise, or a price in the report's currency. */
  readonly dilution: Dilution | null;
  readonly dilutionNote: string | null;
}

/** Figures for the latest saved quarter; null when nothing is saved. */
export function runwayView(reports: readonly CashFlowReport[], close: { close: Decimal; currency: string } | null): RunwayView | null {
  const latest = reports[0];
  if (!latest) return null;
  const runway = cashRunway(latest);
  const recent = reports.slice(0, 4);
  const avg = averageBurn(recent);
  const funding = runway.funding;
  const raise = raiseNeeded(runway, RAISE_ASSUMPTIONS.targetQuarters);
  let dilution: Dilution | null = null;
  let dilutionNote: string | null = null;
  if (raise.isZero()) dilutionNote = `Funding already covers ${RAISE_ASSUMPTIONS.targetQuarters} quarters at the latest burn, so no raise is assumed.`;
  else if (!latest.sharesOnIssue) dilutionNote = "Add shares on issue to the latest report to estimate dilution.";
  else if (!close || close.currency !== latest.currency) dilutionNote = `No stored ${latest.currency} share price to estimate the placement price from.`;
  else dilution = dilutionEstimate({ raise, price: close.close, discount: RAISE_ASSUMPTIONS.discount, sharesOnIssue: latest.sharesOnIssue });
  return {
    latest,
    runway,
    averageBurn: avg,
    averageQuarters: avg.isZero() ? null : funding.dividedBy(avg),
    quartersAveraged: recent.length,
    raise,
    dilution,
    dilutionNote,
  };
}

const QUARTERLY_REPORT = /\b(quarterly\s+(activities|cash\s*flow)|appendix\s*(4c|5b)|4c|5b)\b/i;
/** Reports are lodged within a month of the quarter's end, so one seen later than this is for a newer quarter. */
const LODGEMENT_DAYS = 31;
/** With nothing saved, quarterly reports seen in this many days count. */
const RECENT_DAYS = 120;

/**
 * The newest quarterly cash flow report that arrived as an event (CommSec alert
 * or investor relations email, issue #250) and is newer than the latest saved
 * quarter: a prompt to read its PDF into the form. Null when none is waiting. Pure.
 */
export function waitingQuarterlyReport(events: readonly OrionEvent[], reports: readonly CashFlowReport[], today: PlainDate): OrionEvent | null {
  const latest = reports.reduce<PlainDate | null>((max, r) => (max === null || r.quarterEnded > max ? r.quarterEnded : max), null);
  const after = latest ? addDays(latest, LODGEMENT_DAYS) : addDays(today, -RECENT_DAYS);
  const waiting = events.filter((e) => e.status === "active" && e.occurredOn > after && e.occurredOn <= today && QUARTERLY_REPORT.test(e.title));
  return waiting.reduce<OrionEvent | null>((newest, e) => (newest === null || e.occurredOn > newest.occurredOn ? e : newest), null);
}
