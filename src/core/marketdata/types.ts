import type { CurrencyCode, Decimal, PeriodLength, PlainDate } from "@/core/finance";

/**
 * Provider-independent market data contracts (ARCHITECTURE §6, D-009).
 * Modules never call a provider directly; they use these interfaces through the
 * market data service. Every result says which provider produced it, under what
 * licence, when, and carries the raw response so it can be stored as received.
 */

/** How provider data may be used. Matches the `data_licence` database enum. */
export type Licence = "personal" | "public" | "redistributable";

/** Stable provider name, e.g. "eodhd" or "fake". Used as `provider` in stored rows. */
export type ProviderId = string;

/** A provider's own symbol for a security, e.g. "BHP.AU". Mapped via security_identifiers. */
export interface ProviderSymbol {
  readonly provider: ProviderId;
  readonly symbol: string;
  /** The currency the share trades in, where one exchange lists shares in several (London, Toronto). */
  readonly currency?: CurrencyCode;
}

export interface DateRange {
  /** First date, inclusive. */
  readonly from: PlainDate;
  /** Last date, inclusive. */
  readonly to: PlainDate;
}

/** The provider's response exactly as received, kept for the raw-response store (#16). */
export interface RawResponse {
  /** What was asked, without secrets (e.g. endpoint and parameters, never an API key). */
  readonly request: string;
  readonly contentType: string;
  readonly body: string;
}

export interface ProviderResult<T> {
  readonly data: T;
  readonly provider: ProviderId;
  readonly licence: Licence;
  /** UTC instant the response was received. */
  readonly retrievedAt: Date;
  readonly raw: RawResponse;
}

/** One trading day's prices in the security's trading currency. */
export interface PriceBar {
  readonly date: PlainDate;
  readonly open: Decimal | null;
  readonly high: Decimal | null;
  readonly low: Decimal | null;
  readonly close: Decimal;
  /** Close adjusted for splits and dividends, if the provider supplies it. */
  readonly adjustedClose: Decimal | null;
  readonly volume: Decimal | null;
  readonly currency: CurrencyCode;
}

/** 1 base = rate quote on `date`. Same convention as the finance library's FxRate. */
export interface FxQuote {
  readonly base: CurrencyCode;
  readonly quote: CurrencyCode;
  readonly date: PlainDate;
  readonly rate: Decimal;
}

export type StatementType = "income" | "balance_sheet" | "cash_flow";

/** A financial statement as reported (ARCHITECTURE §4, financial_reports). */
export interface FinancialStatement {
  readonly type: StatementType;
  /** The company's own label, e.g. "FY2026" or "1H FY2026". */
  readonly fiscalPeriod: string;
  readonly periodStart: PlainDate;
  readonly periodEnd: PlainDate;
  /** Annual, half-year or quarter. A balance sheet takes the length of the period it closes. */
  readonly periodLength: PeriodLength;
  readonly accountingStandard: AccountingStandard;
  readonly currency: CurrencyCode;
  /** Multiplier for every value, e.g. 1_000_000 when figures are in millions. */
  readonly unit: Decimal;
  readonly lineItems: readonly StatementLineItem[];
}

export type AccountingStandard = "us_gaap" | "ifrs" | "other" | "unknown";

export interface StatementLineItem {
  /** The provider's or company's label, kept as reported. */
  readonly label: string;
  /** Orion's standard line code (core/finance STANDARD_LINES) where the line maps to one. */
  readonly code: string | null;
  readonly value: Decimal;
}

export type CorporateAction =
  | {
      readonly type: "dividend";
      readonly exDate: PlainDate;
      readonly payDate: PlainDate | null;
      /** Cash amount per share. */
      readonly amount: Decimal;
      readonly currency: CurrencyCode;
      /** Percentage franked, 0 to 100, for Australian dividends; null if unknown. */
      readonly frankingPercent: Decimal | null;
    }
  | {
      readonly type: "split";
      readonly exDate: PlainDate;
      /** Holders of `from` shares receive `to` shares (2-for-1: from 1, to 2). */
      readonly from: Decimal;
      readonly to: Decimal;
    };

export interface PriceProvider {
  readonly id: ProviderId;
  getDailyPrices(symbol: ProviderSymbol, range: DateRange): Promise<ProviderResult<PriceBar[]>>;
}

export interface FxProvider {
  readonly id: ProviderId;
  getDailyFxRates(base: CurrencyCode, quote: CurrencyCode, range: DateRange): Promise<ProviderResult<FxQuote[]>>;
}

export interface FundamentalsProvider {
  readonly id: ProviderId;
  getFinancialStatements(symbol: ProviderSymbol): Promise<ProviderResult<FinancialStatement[]>>;
}

export interface CorporateActionsProvider {
  readonly id: ProviderId;
  getCorporateActions(symbol: ProviderSymbol, range: DateRange): Promise<ProviderResult<CorporateAction[]>>;
}
