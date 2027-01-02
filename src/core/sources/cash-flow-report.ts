import { toDecimal } from "@/core/finance";
import { extractPdfCells } from "./pdf-text";

/**
 * Reads the figures of an ASX quarterly cash flow report (Appendix 4C or 5B)
 * from the PDF a company lodges, to prefill the cash runway form (issue #250,
 * feeding #198). Nothing is saved from here: the person checks the figures and
 * saves them through the usual form.
 *
 * Both forms number their items the same way since the 2019 revision: 1.9 net
 * operating cash flow, 2.6 investing, 3.10 financing, 4.6 cash at the end of the
 * period, 7.5 unused finance facilities, and section 8 the company's own
 * estimate of quarters of funding (8.7 in a 5B, 8.5 in a 4C). pdf.js gives the
 * text in content order, and in lodged reports each item's label is followed by
 * its current-quarter figure, so the text is joined and read item by item.
 * Layouts checked against lodged 4C and 5B reports on 2026-12-19.
 */

export type CashFlowReportForm = "4C" | "5B";

/** Figures as printed, in the report's unit: outflows negative, a dash read as 0. */
export interface CashFlowReportDraft {
  form: CashFlowReportForm;
  /** ISO date, e.g. "2026-09-30". */
  quarterEnded: string;
  currency: string;
  /** "1000" when the report is in thousands (the usual $A'000), "1" for dollars. */
  unit: "1000" | "1";
  cash: string;
  operating: string;
  investing: string;
  financing: string;
  unusedFacilities: string;
  /** The company's own estimate of quarters of funding, as printed ("5.3"), or null. */
  reportedQuarters: string | null;
}

export class CashFlowReportReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CashFlowReportReadError";
  }
}

/** Upload limits for a lodged report: the activities report usually comes with it. */
export const CASH_FLOW_REPORT_MAX_BYTES = 5 * 1024 * 1024;
export const CASH_FLOW_REPORT_MAX_PAGES = 80;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
// A figure as printed: (1,234) for an outflow, 1,234, a dash or "nil" for nothing.
const FIGURE = String.raw`(\(\s*[\d,]+(?:\.\d+)?\s*\)|-?[\d,]+(?:\.\d+)?|[-–—]|nil)`;
const NET = String.raw`Net\s+cash\s+from\s*\/\s*\(\s*used\s+in\s*\)\s*`;

const ITEMS = {
  operating: new RegExp(String.raw`\b1\.9\s+${NET}operating\s+activities\s+${FIGURE}`, "i"),
  investing: new RegExp(String.raw`\b2\.6\s+${NET}investing\s+activities\s+${FIGURE}`, "i"),
  financing: new RegExp(String.raw`\b3\.10\s+${NET}financing\s+(?:activities\s+)?${FIGURE}`, "i"),
  cash: new RegExp(String.raw`\b4\.6\s+Cash\s+and\s+cash\s+equivalents\s+at\s+end\s+of\s+(?:the\s+)?(?:period|quarter)\s+${FIGURE}`, "i"),
} as const;
const UNUSED = new RegExp(String.raw`\b7\.5\s+Unused\s+financ\w*\s+facilities\s+available\s+at\s+quarter\s+end\s+${FIGURE}`, "i");
const QUARTERS = /Estimated\s+quarters\s+of\s+funding\s+available\s*\(item[^)]*\)\s*(\d+(?:\.\d+)?|N\s*\/\s*A)/i;

/** Normalises a printed figure: "(2,928)" → "-2928", "15,372" → "15372", "-" → "0". */
export function normaliseFigure(printed: string): string {
  const text = printed.trim();
  if (/^([-–—]|nil)$/i.test(text)) return "0";
  const negative = text.startsWith("(") || text.startsWith("-");
  const digits = text.replace(/[(),\s-]/g, "");
  if (!/^\d+(\.\d+)?$/.test(digits)) throw new CashFlowReportReadError(`Could not read the figure "${printed}".`);
  const value = digits.replace(/^0+(?=\d)/, "");
  return negative && !/^0+(\.0+)?$/.test(value) ? `-${value}` : value;
}

function formOf(text: string): CashFlowReportForm {
  if (/Appendix\s+5B\s+Mining\s+exploration/i.test(text)) return "5B";
  if (/Appendix\s+4C\s+Quarterly\s+cash\s+flow\s+report/i.test(text)) return "4C";
  const first = /Appendix\s+(4C|5B)/i.exec(text);
  if (!first) throw new CashFlowReportReadError("This does not look like an Appendix 4C or 5B: neither form is named in it.");
  return first[1]!.toUpperCase() as CashFlowReportForm;
}

function quarterEndedOf(text: string): string {
  const at = text.search(/Quarter\s+ended\s*\(/i);
  if (at < 0) throw new CashFlowReportReadError("The report's \"Quarter ended\" line was not found.");
  const after = text.slice(at, at + 200);
  const m = new RegExp(String.raw`\b(\d{1,2})\s*(?:st|nd|rd|th)?\s+(${MONTHS.join("|")})\s*,?\s+(\d{4})\b`, "i").exec(after);
  if (!m) throw new CashFlowReportReadError("The quarter's end date could not be read.");
  const month = MONTHS.indexOf(m[2]!.toLowerCase()) + 1;
  const day = Number(m[1]);
  const iso = `${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== day) throw new CashFlowReportReadError(`The quarter's end date "${m[0]}" is not a real date.`);
  return iso;
}

function unitOf(text: string): { currency: string; unit: "1000" | "1" } {
  const at = text.search(/statement\s+of\s+cash\s+flows/i);
  const near = at < 0 ? text : text.slice(at, at + 400);
  const m = /(?:\$\s*(A|US|NZ|C)|(A|US|NZ|C)\s*\$)\s*['’`]?\s*(000)?/i.exec(near);
  const code = (m?.[1] ?? m?.[2] ?? "A").toUpperCase();
  const currency = { A: "AUD", US: "USD", NZ: "NZD", C: "CAD" }[code] ?? "AUD";
  return { currency, unit: m && !m[3] ? "1" : "1000" };
}

/** Reads the figures from the report's text (content order, cells joined by spaces). Pure. */
export function parseCashFlowReportText(text: string): CashFlowReportDraft {
  const flat = text.replace(/\s+/g, " ");
  const form = formOf(flat);
  const quarterEnded = quarterEndedOf(flat);
  const { currency, unit } = unitOf(flat);
  const figures = {} as Record<keyof typeof ITEMS, string>;
  const missing: string[] = [];
  for (const [name, pattern] of Object.entries(ITEMS) as [keyof typeof ITEMS, RegExp][]) {
    const m = pattern.exec(flat);
    if (m) figures[name] = normaliseFigure(m[1]!);
    else missing.push({ operating: "1.9", investing: "2.6", financing: "3.10", cash: "4.6" }[name]);
  }
  if (missing.length > 0) throw new CashFlowReportReadError(`Item${missing.length > 1 ? "s" : ""} ${missing.join(", ")} could not be read; enter the figures by hand.`);
  if (figures.cash.startsWith("-")) throw new CashFlowReportReadError("Cash at the end of the quarter came out negative; enter the figures by hand.");
  const unused = UNUSED.exec(flat);
  const quarters = QUARTERS.exec(flat);
  return {
    form,
    quarterEnded,
    currency,
    unit,
    cash: figures.cash,
    operating: figures.operating,
    investing: figures.investing,
    financing: figures.financing,
    unusedFacilities: unused ? normaliseFigure(unused[1]!).replace(/^-/, "") : "0",
    reportedQuarters: quarters && !/N/i.test(quarters[1]!) ? quarters[1]! : null,
  };
}

const OPENING = new RegExp(String.raw`\b4\.1\s+Cash\s+and\s+cash\s+equivalents\s+at\s+beginning\s+of\s+(?:the\s+)?(?:period|quarter)\s+${FIGURE}`, "i");
const EXCHANGE = new RegExp(String.raw`\b4\.5\s+Effect\s+of\s+movement\s+in\s+exchange\s+rates\s+on\s+cash\s+held\s+${FIGURE}`, "i");

/**
 * Reads the form from a filing's text in markdown, with nobody to check it: the
 * figures must add up as the form does (opening cash, the three flows and the
 * exchange rate effect give closing cash), or it is refused. Pure.
 */
export function readCashFlowReportMarkdown(markdown: string): CashFlowReportDraft {
  const text = markdown
    .replace(/<!--.*?-->/gs, " ")
    .replace(/<[^<>]{1,40}>/g, " ")
    .replace(/[*|_#]/g, " ")
    .replace(/\s+/g, " ");
  // Only the form itself: the activities report before it can quote figures in its own way.
  const start = text.search(/Appendix\s+(?:4C|5B)\s+(?:Mining\s+exploration|Quarterly\s+cash\s+flow\s+report)/i);
  if (start < 0) throw new CashFlowReportReadError("No Appendix 4C or 5B was found in this document.");
  const form = text.slice(start);
  const draft = parseCashFlowReportText(form);
  const opening = OPENING.exec(form);
  const exchange = EXCHANGE.exec(form);
  if (!opening || !exchange) throw new CashFlowReportReadError("Opening cash or the exchange rate effect could not be read, so the figures could not be checked.");
  const worked = [normaliseFigure(opening[1]!), draft.operating, draft.investing, draft.financing, normaliseFigure(exchange[1]!)].reduce((sum, v) => sum.plus(toDecimal(v)), toDecimal(0));
  // Each of the five is rounded in print.
  if (worked.minus(toDecimal(draft.cash)).abs().greaterThan(3)) throw new CashFlowReportReadError("The cash flows do not add up to the closing cash.");
  return draft;
}

/** Reads a lodged 4C or 5B PDF (the cash flow pages may follow an activities report). */
export async function readCashFlowReportPdf(bytes: Uint8Array): Promise<CashFlowReportDraft> {
  const cells = await extractPdfCells(bytes, { maxBytes: CASH_FLOW_REPORT_MAX_BYTES, maxPages: CASH_FLOW_REPORT_MAX_PAGES });
  return parseCashFlowReportText(cells.map((c) => c.text).join(" "));
}
