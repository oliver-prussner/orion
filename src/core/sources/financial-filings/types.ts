/**
 * FinancialFilings (financialreports.eu) as Orion's free source for ASX
 * announcements (D-042). Metadata only is stored; documents are opened at the
 * provider. Terms: personal and internal use, internal copies allowed, no bulk
 * copying and no model training, so Orion keeps only filings of companies it
 * tracks.
 */
export const FINANCIAL_FILINGS_PROVIDER_ID = "financial-filings";
export const FINANCIAL_FILINGS_BASE_URL = "https://api.financialreports.eu";

/** Free plan: 500 credits a month; a list page costs 1, a document as text 6, statements 40. */
export const FREE_MONTHLY_CREDITS = 500;
export const CREDIT_COST = { listPage: 1, markdown: 6, financials: 40 } as const;

/** How much Orion cares about a kind of announcement, before any signal rule looks at it. */
export type AnnouncementImportance = "high" | "medium" | "low";

/** Orion's reading of each of the provider's 30 filing type codes. */
export interface AnnouncementKind {
  readonly code: string;
  readonly label: string;
  readonly importance: AnnouncementImportance;
  /** Event spine category (events.category). */
  readonly category: "results" | "periodic_report" | "dividend" | "capital" | "takeover" | "guidance" | "governance" | "ownership" | "other";
  /** Signal rules (D-041) this kind can feed; empty when none. */
  readonly signals: readonly string[];
}

/** One announcement as Orion stores it. Times are UTC. */
export interface Announcement {
  /** The provider's filing id, as text. */
  readonly providerId: string;
  readonly providerCompanyId: number;
  readonly companyName: string;
  readonly isins: readonly string[];
  readonly title: string;
  /** When the company released it (published_at in the event spine). */
  readonly releasedAt: Date;
  readonly typeCode: string;
  readonly typeName: string;
  readonly categoryName: string;
  /** The exchange's own heading, e.g. "Change in substantial holding"; may be null. */
  readonly sourceFilingType: string | null;
  readonly documentUrl: string | null;
  readonly viewerUrl: string | null;
  readonly realtime: boolean;
}

/** Monthly allowance as the provider reported it on the last response. */
export interface CreditStatus {
  readonly monthlyLimit: number | null;
  readonly monthlyRemaining: number | null;
  readonly unit: "credits" | "requests" | null;
  readonly charged: number | null;
}
