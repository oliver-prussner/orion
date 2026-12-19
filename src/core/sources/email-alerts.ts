/**
 * Reads an alert or investor-relations email forwarded from ollie's Gmail
 * (issue #250) into a small, structured note: what kind of alert it is, which
 * ASX code it names, a headline and the most useful link. Pure; no I/O.
 *
 * No real CommSec alert email was available when this was written (alerts were
 * not switched on), so the rules are deliberately loose and every result keeps
 * the raw subject and text next to it: an email the rules cannot read becomes
 * `unknown` and is still shown, never dropped. Alert data is a trigger to look
 * at the announcement itself, never the record (CommSec's alert terms).
 */

export const EMAIL_ALERT_KINDS = ["announcement", "price", "volume", "ex_dividend", "ir_email", "unknown"] as const;
export type EmailAlertKind = (typeof EMAIL_ALERT_KINDS)[number];

export interface AlertEmail {
  readonly from: string;
  readonly subject: string;
  readonly text: string;
  readonly links: readonly string[];
}

export interface ParsedAlert {
  readonly kind: EmailAlertKind;
  /** ASX code named in the email, upper case; null when none or more than one is plausible. */
  readonly code: string | null;
  readonly headline: string;
  readonly link: string | null;
}

/** Words in capitals that are not ASX codes. */
const NOT_CODES = new Set([
  "ASX", "ETF", "ETFS", "IPO", "CEO", "CFO", "AGM", "EGM", "USD", "AUD", "NZD", "GST", "FY", "HY", "PDF", "URL", "NEW", "THE", "AND", "FOR",
  "YOUR", "ALERT", "PRICE", "VOLUME", "COMMSEC", "CBA", "MARKET", "SENSITIVE", "NOTICE", "UPDATE", "REPORT", "QUARTERLY", "ANNUAL", "HALF",
]);

const isCommSec = (from: string) => /@([a-z0-9-]+\.)*commsec\.com\.au>?\s*$/i.test(from.trim());

function kindOf(subject: string, text: string, commsec: boolean): EmailAlertKind {
  const s = subject.toLowerCase();
  if (!commsec) return "ir_email";
  if (/\bex[- ]?div(idend)?\b/.test(s)) return "ex_dividend";
  if (/announcement/.test(s)) return "announcement";
  if (/\bvolume\b/.test(s)) return "volume";
  if (/\bprice\b/.test(s) || /\b(above|below|reached|risen|fallen|rose|fell)\b/.test(s)) return "price";
  // Subject alone said nothing: look at the start of the text once.
  const t = text.slice(0, 400).toLowerCase();
  if (/\balert\b/.test(s) || /\balert\b/.test(t)) {
    if (/\bex[- ]?div(idend)?\b/.test(t)) return "ex_dividend";
    if (/announcement/.test(t)) return "announcement";
    if (/\bvolume\b/.test(t)) return "volume";
    if (/\bprice\b/.test(t)) return "price";
  }
  return "unknown";
}

/** The ASX code an email names: "ASX:BHP", "(BHP)" or a lone capitalised code in the subject. */
export function asxCodeIn(subject: string, text = ""): string | null {
  const tagged = [...`${subject}\n${text.slice(0, 2000)}`.matchAll(/\bASX\s*[:\-]\s*([A-Z0-9]{3,6})\b/g)].map((m) => m[1]!);
  const unique = (codes: string[]) => [...new Set(codes.filter((c) => !NOT_CODES.has(c) && /[A-Z]/.test(c)))];
  if (unique(tagged).length === 1) return unique(tagged)[0]!;
  if (unique(tagged).length > 1) return null;
  const bracketed = unique([...subject.matchAll(/\(([A-Z0-9]{3,6})\)/g)].map((m) => m[1]!));
  if (bracketed.length === 1) return bracketed[0]!;
  if (bracketed.length > 1) return null;
  const bare = unique([...subject.matchAll(/(?<![A-Za-z0-9])([A-Z][A-Z0-9]{2,5})(?![A-Za-z0-9])/g)].map((m) => m[1]!));
  return bare.length === 1 ? bare[0]! : null;
}

function bestLink(links: readonly string[]): string | null {
  const web = links.filter((l) => /^https:\/\//i.test(l) && !/unsubscribe|preferences|privacy/i.test(l));
  return web.find((l) => /asx\.com\.au/i.test(l)) ?? web.find((l) => /announcement|\.pdf(\?|$)/i.test(l)) ?? web[0] ?? null;
}

export function parseAlertEmail(email: AlertEmail): ParsedAlert {
  const subject = email.subject.replace(/\s+/g, " ").trim();
  return {
    kind: kindOf(subject, email.text, isCommSec(email.from)),
    code: asxCodeIn(subject, email.text),
    headline: (subject || email.text.trim().split("\n")[0] || "(no subject)").slice(0, 300),
    link: bestLink(email.links),
  };
}
