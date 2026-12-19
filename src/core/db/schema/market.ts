import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  check,
  date,
  index,
  numeric,
  pgEnum,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { bytea, currencyCheck, currencyCode, id, timestamps } from "./columns";

// Reference and market data (ARCHITECTURE §4, §6). Shared by all users: signed-in
// users may read it; only server jobs (which bypass row-level security) write it.
// Every provider row carries its provider, retrieval time and licence tag.

const readForSignedIn = (name: string) =>
  pgPolicy(name, { for: "select", to: authenticatedRole, using: sql`true` });

/** How provider data may be used (ARCHITECTURE §6). */
export const licenceEnum = pgEnum("data_licence", ["personal", "public", "redistributable"]);
export const securityTypeEnum = pgEnum("security_type", ["stock", "etf"]);
export const securityStatusEnum = pgEnum("security_status", ["active", "delisted"]);

export const exchanges = pgTable(
  "exchanges",
  {
    id: id(),
    /** Orion's short code, e.g. ASX, NASDAQ, NYSE. */
    code: text("code").notNull().unique(),
    /** ISO 10383 market identifier, e.g. XASX. */
    mic: text("mic").notNull().unique(),
    name: text("name").notNull(),
    /** ISO 3166 two-letter country code. */
    country: text("country").notNull(),
    currency: currencyCode("currency").notNull(),
    /** IANA time zone used for trading dates, e.g. Australia/Sydney. */
    timeZone: text("time_zone").notNull(),
    ...timestamps(),
  },
  () => [
    check("exchanges_currency_format", currencyCheck("currency")),
    check("exchanges_country_format", sql`country ~ '^[A-Z]{2}$'`),
    readForSignedIn("exchanges_read"),
  ],
);

/** The one security master (CLAUDE.md §3.6). */
export const securities = pgTable(
  "securities",
  {
    id: id(),
    exchangeId: uuid("exchange_id")
      .notNull()
      .references(() => exchanges.id),
    ticker: text("ticker").notNull(),
    name: text("name").notNull(),
    type: securityTypeEnum("type").notNull(),
    currency: currencyCode("currency").notNull(),
    isin: text("isin"),
    status: securityStatusEnum("status").notNull().default("active"),
    listedOn: date("listed_on"),
    delistedOn: date("delisted_on"),
    /**
     * The security this one became after a rename, ticker change, takeover or
     * merger (issue #257). Follow the chain to the current listing.
     */
    successorId: uuid("successor_id").references((): AnyPgColumn => securities.id),
    ...timestamps(),
  },
  (t) => [
    // Tickers are reused after delisting, so only active listings must be unique.
    uniqueIndex("securities_active_ticker_uq").on(t.exchangeId, t.ticker).where(sql`status = 'active'`),
    // One active listing per ISIN on an exchange (the same ISIN may trade on two exchanges).
    uniqueIndex("securities_active_isin_uq").on(t.exchangeId, t.isin).where(sql`isin is not null and status = 'active'`),
    index("securities_successor_idx").on(t.successorId),
    check("securities_successor_not_self", sql`successor_id is null or successor_id <> id`),
    check("securities_currency_format", currencyCheck("currency")),
    check("securities_isin_format", sql`isin is null or isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'`),
    check("securities_delisting", sql`(status = 'delisted') = (delisted_on is not null)`),
    readForSignedIn("securities_read"),
  ],
);

/** Maps a security to each provider's symbol for it (e.g. EODHD "WA1.AU"). */
export const securityIdentifiers = pgTable(
  "security_identifiers",
  {
    id: id(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    symbol: text("symbol").notNull(),
    validFrom: date("valid_from").notNull(),
    /** Null while the mapping is current. */
    validTo: date("valid_to"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("security_identifiers_provider_symbol_uq").on(t.provider, t.symbol, t.validFrom),
    index("security_identifiers_security_idx").on(t.securityId),
    // The current mapping, read on every provider call (issue #257).
    index("security_identifiers_current_idx").on(t.securityId, t.provider).where(sql`valid_to is null`),
    index("security_identifiers_current_symbol_idx").on(t.provider, t.symbol).where(sql`valid_to is null`),
    check("security_identifiers_validity", sql`valid_to is null or valid_to >= valid_from`),
    readForSignedIn("security_identifiers_read"),
  ],
);

/** End-of-day prices as each provider reported them, in the security's trading currency. */
export const pricesDaily = pgTable(
  "prices_daily",
  {
    id: id(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    /** Trading date in the exchange's time zone. */
    date: date("date").notNull(),
    open: numeric("open"),
    high: numeric("high"),
    low: numeric("low"),
    close: numeric("close").notNull(),
    adjustedClose: numeric("adjusted_close"),
    volume: numeric("volume"),
    currency: currencyCode("currency").notNull(),
    provider: text("provider").notNull(),
    licence: licenceEnum("licence").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("prices_daily_security_date_provider_uq").on(t.securityId, t.date, t.provider),
    check("prices_daily_currency_format", currencyCheck("currency")),
    check("prices_daily_non_negative", sql`close >= 0 and (open is null or open >= 0) and (high is null or high >= 0) and (low is null or low >= 0) and (volume is null or volume >= 0)`),
    check("prices_daily_high_low", sql`high is null or low is null or high >= low`),
    readForSignedIn("prices_daily_read"),
  ],
);

/** Daily FX rates: 1 base = rate quote (same convention as the finance library). */
export const fxRatesDaily = pgTable(
  "fx_rates_daily",
  {
    id: id(),
    base: currencyCode("base").notNull(),
    quote: currencyCode("quote").notNull(),
    date: date("date").notNull(),
    rate: numeric("rate").notNull(),
    provider: text("provider").notNull(),
    licence: licenceEnum("licence").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("fx_rates_daily_pair_date_provider_uq").on(t.base, t.quote, t.date, t.provider),
    check("fx_rates_daily_currency_format", sql`base ~ '^[A-Z]{3}$' and quote ~ '^[A-Z]{3}$'`),
    check("fx_rates_daily_distinct", sql`base <> quote`),
    check("fx_rates_daily_positive", sql`rate > 0`),
    readForSignedIn("fx_rates_daily_read"),
  ],
);

export const corporateActionTypeEnum = pgEnum("corporate_action_type", ["dividend", "split"]);

/**
 * Dividends and splits as each provider reported them (issue #170). Reference
 * data shared by all users, written only by server jobs; the ledger stays the
 * source of truth for ollie's holdings, and these are only used to check it.
 * A provider's correction is a new row that supersedes the old one (review T5).
 */
export const corporateActions = pgTable(
  "corporate_actions",
  {
    id: id(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    type: corporateActionTypeEnum("type").notNull(),
    /** Ex-date in the exchange's time zone. */
    exDate: date("ex_date").notNull(),
    payDate: date("pay_date"),
    /** Dividend: cash per share, in `currency`. */
    amount: numeric("amount"),
    currency: currencyCode("currency"),
    /** Dividend: percentage franked, 0 to 100; null if unknown. */
    frankingPercent: numeric("franking_percent"),
    /** Split: holders of `split_from` shares receive `split_to` shares. */
    splitFrom: numeric("split_from"),
    splitTo: numeric("split_to"),
    provider: text("provider").notNull(),
    licence: licenceEnum("licence").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    /** When Orion first held this version of the action. Never changes. */
    knownAt: timestamp("known_at", { withTimezone: true }).notNull().defaultNow(),
    /** The earlier version this correction replaces (point-in-time, ARCHITECTURE §12.7). */
    supersedesId: uuid("supersedes_id").references((): AnyPgColumn => corporateActions.id),
    /** When a correction replaced this version; null while current. */
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("corporate_actions_security_type_date_provider_uq")
      .on(t.securityId, t.type, t.exDate, t.provider)
      .where(sql`superseded_at is null`),
    uniqueIndex("corporate_actions_supersedes_uq").on(t.supersedesId),
    check("corporate_actions_superseded_after_known", sql`superseded_at is null or superseded_at >= known_at`),
    check(
      "corporate_actions_shape",
      sql`(type = 'dividend' and amount is not null and amount >= 0 and currency is not null and split_from is null and split_to is null
        and (franking_percent is null or (franking_percent >= 0 and franking_percent <= 100)))
        or (type = 'split' and split_from > 0 and split_to > 0 and amount is null and currency is null and franking_percent is null)`,
    ),
    check("corporate_actions_currency_format", sql`currency is null or currency ~ '^[A-Z]{3}$'`),
    readForSignedIn("corporate_actions_read"),
  ],
);

/** When each security's corporate actions were last read from a provider, and up to which date. */
export const corporateActionSyncs = pgTable(
  "corporate_action_syncs",
  {
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    /** The last day the read covered. */
    checkedTo: date("checked_to").notNull(),
  },
  (t) => [primaryKey({ columns: [t.securityId, t.provider] }), readForSignedIn("corporate_action_syncs_read")],
);

export const dataQualityCheckEnum = pgEnum("data_quality_check", ["price_jump", "price_gap", "statement_parts", "balance_sheet"]);

/**
 * Problems found in stored market data (ARCHITECTURE §6, issue #172), shown
 * rather than hidden. Reference data written by the daily check job: an issue
 * found again stays open, one no longer found is marked resolved.
 */
export const dataQualityIssues = pgTable(
  "data_quality_issues",
  {
    id: id(),
    securityId: uuid("security_id")
      .notNull()
      .references(() => securities.id, { onDelete: "cascade" }),
    check: dataQualityCheckEnum("check").notNull(),
    /** The trading day or period end the problem is about. */
    subjectDate: date("subject_date").notNull(),
    detail: text("detail").notNull(),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("data_quality_issues_security_check_date_uq").on(t.securityId, t.check, t.subjectDate),
    index("data_quality_issues_open_idx").on(t.resolvedAt),
    readForSignedIn("data_quality_issues_read"),
  ],
);

/**
 * Provider responses exactly as received (ARCHITECTURE §6 "raw first"), so data
 * can be re-parsed, errors traced and providers switched. Server-only: row-level
 * security is on with no policies, so only server jobs can read or write it.
 */
export const providerResponses = pgTable(
  "provider_responses",
  {
    id: id(),
    provider: text("provider").notNull(),
    /** Stable cache key for the request (e.g. "prices:WA1.AU:2026-12-01:2026-12-15"). */
    requestKey: text("request_key").notNull(),
    /** Human-readable description of the request, never containing an API key. */
    request: text("request").notNull(),
    contentType: text("content_type").notNull(),
    /** The body as received; null once compressed into body_gzip (bodies older than a year, issue #257). */
    body: text("body"),
    /** The same bytes gzip-compressed; set only when body is null. */
    bodyGzip: bytea("body_gzip"),
    /** SHA-256 of the body in hex, to spot identical responses and tampering. */
    bodySha256: text("body_sha256").notNull(),
    licence: licenceEnum("licence").notNull(),
    /**
     * When this exact body was last received. A repeat call that returns the
     * same bytes as the latest stored response moves this forward instead of
     * storing the body again (issue #257).
     */
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    /** When this body was first received, once it has been received again; null means at `retrieved_at`. */
    firstRetrievedAt: timestamp("first_retrieved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("provider_responses_lookup_idx").on(t.provider, t.requestKey, t.retrievedAt),
    index("provider_responses_sha256_idx").on(t.bodySha256),
    check("provider_responses_one_body", sql`(body is null) <> (body_gzip is null)`),
    check("provider_responses_first_retrieved", sql`first_retrieved_at is null or first_retrieved_at <= retrieved_at`),
    check("provider_responses_sha256_format", sql`body_sha256 ~ '^[0-9a-f]{64}$'`),
  ],
).enableRLS();
