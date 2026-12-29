import { sql } from "drizzle-orm";
import { check, date, index, numeric, pgPolicy, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { authenticatedRole } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id, timestamps } from "./columns";

// The discovery universe (issue #203, recommendations step 1): a few figures for
// every US filer from SEC's free frames API, so screens can look beyond the
// companies Orion already tracks. Reference data: signed-in users read it; only
// the sync-universe job writes it. Rows are never updated: a restated figure
// arrives with a new filing (accession) and is a new row, so what was known on
// a date can be read back (ARCHITECTURE §12.7). SEC's quarterly data sets
// (#241) add older years and each filing's date.

const readForSignedIn = (name: string) => pgPolicy(name, { for: "select", to: authenticatedRole, using: sql`true` });

/** Companies in the universe, keyed by SEC CIK, with their listing when SEC gives one. */
export const universeCompanies = pgTable(
  "universe_companies",
  {
    id: id(),
    provider: text("provider").notNull(),
    /** CIK without leading zeros. */
    cik: text("cik").notNull(),
    name: text("name").notNull(),
    /** Ticker and exchange from SEC's company list; null when SEC lists none. */
    ticker: text("ticker"),
    exchange: text("exchange"),
    /** Newest close in US dollars from SEC's fails-to-deliver files (D-156), as traded and two to six weeks old; null when none was read. */
    close: numeric("close"),
    closeOn: date("close_on"),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("universe_companies_cik_uq").on(t.provider, t.cik),
    index("universe_companies_ticker_idx").on(t.ticker),
    readForSignedIn("universe_companies_read"),
  ],
);

/** One figure for one company and period, as SEC's frames API gave it. */
export const universeFigures = pgTable(
  "universe_figures",
  {
    id: id(),
    provider: text("provider").notNull(),
    cik: text("cik").notNull(),
    /** Orion's standard line code, e.g. revenue. */
    metric: text("metric").notNull(),
    /** SEC frame period, e.g. CY2025 (a year) or CY2025Q4I (a balance at the year end). */
    period: text("period").notNull(),
    periodEnd: date("period_end").notNull(),
    value: numeric("value").notNull(),
    currency: currencyCode("currency").notNull(),
    /** SEC accession number of the filing the figure comes from. */
    accession: text("accession").notNull(),
    /** The XBRL concept read, e.g. RevenueFromContractWithCustomerExcludingAssessedTax. */
    concept: text("concept").notNull(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    /**
     * Date SEC received the filing, from SEC's quarterly Financial Statement
     * Data Sets (issue #241); null for figures only read from the frames API.
     * Point-in-time reads use it in place of retrieved_at when it is known.
     */
    filedOn: date("filed_on"),
    ...timestamps(),
  },
  (t) => [
    // One filing can give a metric under several tags (D-078): each is kept, and the reader picks.
    uniqueIndex("universe_figures_fact_uq").on(t.provider, t.cik, t.metric, t.concept, t.period, t.accession),
    index("universe_figures_metric_idx").on(t.metric, t.period),
    check("universe_figures_currency_format", currencyCheck("currency")),
    readForSignedIn("universe_figures_read"),
  ],
);
