/**
 * Addresses of a company's screen. The screen is split into five parts, one
 * shown at a time, so a link to a section must also say which part it is in.
 */

export const COMPANY_PARTS = [
  { id: "overview", label: "Overview" },
  { id: "research", label: "Research" },
  { id: "value", label: "Value" },
  { id: "scores", label: "Scores" },
  { id: "notes", label: "My notes" },
] as const;

export type CompanyPart = (typeof COMPANY_PARTS)[number]["id"];

/** Every section that can be linked to (its heading id), and the part it is in. */
export const COMPANY_SECTIONS = {
  research: "research",
  "bear-case": "research",
  "what-changed": "research",
  runway: "research",
  credibility: "research",
  relationships: "research",
  coverage: "research",
  price: "value",
  predictions: "value",
  "forecasts-vs-results": "value",
  "reported-results": "value",
  lessons: "value",
  scores: "scores",
  "evidence-gaps": "scores",
  thesis: "notes",
  decisions: "notes",
  notes: "notes",
  "idea-pipeline": "notes",
  "opportunity-card": "notes",
  "bias-checks": "notes",
} as const satisfies Record<string, CompanyPart>;

export type CompanySection = keyof typeof COMPANY_SECTIONS;

export function companyPartHref(securityId: string, part: CompanyPart): string {
  return `/research/security/${securityId}${part === "overview" ? "" : `?show=${part}`}`;
}

/** The company's screen, opened at a section when one is given. */
export function companyHref(securityId: string, section?: CompanySection): string {
  return section ? `${companyPartHref(securityId, COMPANY_SECTIONS[section])}#${section}` : companyPartHref(securityId, "overview");
}

export function parseCompanyPart(value: string | string[] | undefined): CompanyPart {
  const text = Array.isArray(value) ? value[0] : value;
  return COMPANY_PARTS.find((p) => p.id === text)?.id ?? "overview";
}

/** The part an address like "#scores" belongs to, for links made before the screen was split. */
export function partOfHash(hash: string): CompanyPart | null {
  const id = hash.replace(/^#/, "");
  return Object.hasOwn(COMPANY_SECTIONS, id) ? COMPANY_SECTIONS[id as CompanySection] : null;
}

/** Exchanges the "What if I buy this?" page takes. */
export const FIT_EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;

/** "What if I buy this?" with the company filled in; null for an exchange the page does not take. */
export function fitHref(exchange: string | null, ticker: string, amount?: string): string | null {
  if (!FIT_EXCHANGES.some((e) => e === exchange)) return null;
  return `/portfolio/fit?code=${encodeURIComponent(ticker)}&exchange=${exchange}${amount ? `&amount=${encodeURIComponent(amount)}` : ""}`;
}

/** "What if I sell this?" with the holding filled in. Any exchange: only what is held can be picked there. */
export function sellHref(exchange: string, ticker: string, units?: string): string {
  return `/portfolio/sell?holding=${encodeURIComponent(`${exchange}:${ticker}`)}${units ? `&units=${encodeURIComponent(units)}` : ""}`;
}

/** The company's decision form, opened and filled in for a trade already made, or for keeping the shares. */
export function explainTradeHref(securityId: string, action: "buy" | "sell" | "hold", tradeDate: string): string {
  return `${companyPartHref(securityId, "notes")}&decided=${action}&on=${tradeDate}#record-decision`;
}
