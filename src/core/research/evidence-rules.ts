import type { sourceTypeEnum } from "@/core/db/schema/evidence";

/**
 * Evidence rules shared by research and bear case files (issue #247, review I2).
 *
 * Files in format 2 or later must:
 * - give every source a publication date;
 * - back `verified_fact` and `company_reported` claims with a primary source of
 *   the right kind and a quoted excerpt;
 * - write periods as tokens (FY2026, H1 FY2026, Q3 CY2025) so a claim joins to
 *   the stored statements for that period.
 */

type SourceType = (typeof sourceTypeEnum.enumValues)[number];

/** The company's own documents (PRODUCT_SPEC §3 source priority, company part). */
export const COMPANY_SOURCE_TYPES: readonly SourceType[] = [
  "annual_report",
  "half_year_report",
  "quarterly_report",
  "financial_statements",
  "regulatory_filing",
  "company_announcement",
  "investor_presentation",
  "earnings_call",
];

/** Primary sources: the company's own documents plus official government and regulator publications. */
export const PRIMARY_SOURCE_TYPES: readonly SourceType[] = [...COMPANY_SOURCE_TYPES, "government_publication"];

/** Source types each category may rest on. Categories not listed accept any source. */
const REQUIRED_SOURCE_TYPES: Readonly<Record<string, readonly SourceType[]>> = {
  verified_fact: PRIMARY_SOURCE_TYPES,
  company_reported: COMPANY_SOURCE_TYPES,
};

/** Categories whose claims must quote the source. */
export const EXCERPT_REQUIRED_CATEGORIES: readonly string[] = ["verified_fact", "company_reported"];

/** Categories that rest on judgement rather than a source. */
const JUDGEMENT_CATEGORIES = new Set(["orion_assumption", "analytical_inference", "speculation"]);

const PERIOD_TOKEN = /^(?:(H1|H2|Q1|Q2|Q3|Q4) )?(FY|CY)(\d{4})$/;

export interface PeriodToken {
  /** FY for a financial year, CY for a calendar year. */
  basis: "FY" | "CY";
  year: number;
  /** The whole year, a half or a quarter. */
  part: "full" | "H1" | "H2" | "Q1" | "Q2" | "Q3" | "Q4";
}

/** Reads a period token such as "FY2026", "H1 FY2026" or "Q3 CY2025"; null when it is not one. */
export function parsePeriodToken(value: string): PeriodToken | null {
  const m = PERIOD_TOKEN.exec(value.trim());
  if (!m) return null;
  return { basis: m[2] as PeriodToken["basis"], year: Number(m[3]), part: (m[1] as PeriodToken["part"] | undefined) ?? "full" };
}

export const PERIOD_TOKEN_HINT = 'Write periods like "FY2026", "H1 FY2026" or "Q3 CY2025".';

const TYPE_LABELS: Record<SourceType, string> = {
  annual_report: "annual report",
  half_year_report: "half-year report",
  quarterly_report: "quarterly report",
  financial_statements: "financial statements",
  regulatory_filing: "regulatory filing",
  company_announcement: "company announcement",
  investor_presentation: "investor presentation",
  earnings_call: "earnings call",
  government_publication: "government publication",
  broker_research: "broker research",
  news: "news",
  website: "website",
  data_provider: "data provider",
  other: "other",
};

interface RuleSource {
  ref: string;
  type: SourceType;
  publishedOn?: string | undefined;
  periodCovered?: string | undefined;
}

interface RuleClaim {
  ref: string;
  category: string;
  sourceRef?: string | undefined;
  excerpt?: string | undefined;
  period?: string | undefined;
}

export interface EvidenceIssue {
  message: string;
  path: (string | number)[];
}

/**
 * The stricter checks of format 2. `claims` carry the path of each claim in
 * the file so messages point at the right place.
 */
export function strictEvidenceIssues(
  sources: readonly RuleSource[],
  claims: readonly { claim: RuleClaim; path: (string | number)[] }[],
): EvidenceIssue[] {
  const issues: EvidenceIssue[] = [];
  const byRef = new Map(sources.map((s) => [s.ref, s]));
  sources.forEach((s, i) => {
    if (!s.publishedOn) issues.push({ message: `Source ${s.ref} needs its publication date (publishedOn).`, path: ["sources", i, "publishedOn"] });
    if (s.periodCovered && !parsePeriodToken(s.periodCovered)) {
      issues.push({ message: `Source ${s.ref} period "${s.periodCovered}" is not a period. ${PERIOD_TOKEN_HINT}`, path: ["sources", i, "periodCovered"] });
    }
  });
  for (const { claim: c, path } of claims) {
    if (c.period && !parsePeriodToken(c.period)) {
      issues.push({ message: `Claim ${c.ref} period "${c.period}" is not a period. ${PERIOD_TOKEN_HINT}`, path: [...path, "period"] });
    }
    if (EXCERPT_REQUIRED_CATEGORIES.includes(c.category) && !c.excerpt) {
      issues.push({ message: `Claim ${c.ref} is ${c.category} and must quote the words from the source that support it (excerpt).`, path: [...path, "excerpt"] });
    }
    const allowed = REQUIRED_SOURCE_TYPES[c.category];
    const source = c.sourceRef ? byRef.get(c.sourceRef) : undefined;
    if (allowed && source && !allowed.includes(source.type)) {
      const kinds = c.category === "company_reported" ? "the company's own document" : "a primary source (the company's own document or a government or regulator publication)";
      issues.push({
        message: `Claim ${c.ref} is ${c.category}, so it must cite ${kinds}; ${source.ref} is ${TYPE_LABELS[source.type]}. Use a weaker category such as external_opinion if no primary source says it.`,
        path: [...path, "sourceRef"],
      });
    }
  }
  return issues;
}

/**
 * A warning when a file rests mostly on judgement: more than half its claims
 * are assumptions, inference or speculation. Null when the balance is fine.
 */
export function judgementHeavyWarning(claims: readonly RuleClaim[]): string | null {
  if (claims.length === 0) return null;
  const judgement = claims.filter((c) => JUDGEMENT_CATEGORIES.has(c.category)).length;
  if (judgement * 2 <= claims.length) return null;
  const sourced = claims.filter((c) => c.sourceRef).length;
  return `${judgement} of ${claims.length} claims are assumptions, inference or speculation, and only ${sourced} cite a source. The conclusion rests mostly on judgement: check it harder before relying on it.`;
}

/** Shown when an older file is imported without the format 2 checks. */
export function olderFormatWarning(version: number, current: number): string | null {
  return version < current
    ? `This file uses format ${version}, so the stricter evidence checks of format ${current} (primary sources, excerpts, periods, publication dates) were not applied. Use the current template next time.`
    : null;
}

/** The format 2 rules as template text, shared by the research and bear case instructions. */
export const EVIDENCE_RULES_INSTRUCTIONS = `- \`verified_fact\` must cite a primary source: the company's own document (annual, half-year or quarterly report, financial statements, regulatory filing, company announcement, investor presentation, earnings call) or a government or regulator publication. \`company_reported\` must cite the company's own document. News, broker research, websites and data providers can only carry \`analyst_consensus\` or \`external_opinion\`.
- Every \`verified_fact\` and \`company_reported\` claim quotes the exact words from the source that support it in \`excerpt\`, with the page where you can. Orion refuses the file without them.
- Every source has \`publishedOn\`, the date the document was published. If you cannot find it, do not use the source.
- Write periods as tokens so Orion can match them to stored statements: "FY2026" (the company's financial year ending in 2026), "H1 FY2026" or "H2 FY2026" (half years), "Q1 FY2026" to "Q4 FY2026" (quarters), or "CY2025" and "Q3 CY2025" for calendar periods. A balance at a date belongs to the period it closes, e.g. cash at 30 June 2026 for a June year end is "FY2026".
- Morningstar analyst reports (for example the ones inside CommSec) and IBISWorld profiles are other people's research: give them type \`broker_research\` and use them only for \`external_opinion\` claims. Morningstar's fair value, moat rating and star rating are opinions, never facts. Use them to state what the market or analysts think, so the report can say where Orion's view differs and why. Figures you read in Morningstar DatAnalysis are \`company_reported\` only if you cite the company's own report they come from, with its excerpt.
- A file that rests mostly on inference and speculation is flagged. Prefer fewer, well-sourced claims to many guesses.`;
