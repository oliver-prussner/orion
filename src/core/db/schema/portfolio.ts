import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, numeric, pgEnum, pgPolicy, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { currencyCheck, currencyCode, id, timestamps } from "./columns";
import { users } from "./core";
import { securities } from "./market";

// Portfolio ledger (ARCHITECTURE §4, PRODUCT_SPEC §8, issue #25). Transactions
// are the source of truth; holdings, parcels and valuations are derived from them
// by the finance library and never edited by hand. User-owned: every row has
// user_id and row-level security limits a user to their own rows.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** ollie's own label, e.g. "CommSec trading". Never an account number. */
    name: text("name").notNull(),
    broker: text("broker"),
    baseCurrency: currencyCode("base_currency").notNull(),
    openedOn: date("opened_on"),
    closedOn: date("closed_on"),
    /** Security whose closing prices the account's risk is compared with (beta, tracking error), e.g. an ASX 200 ETF. */
    benchmarkSecurityId: uuid("benchmark_security_id").references(() => securities.id),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("accounts_user_name_uq").on(t.userId, t.name),
    check("accounts_base_currency_format", currencyCheck("base_currency")),
    check("accounts_closed_after_opened", sql`closed_on is null or opened_on is null or closed_on >= opened_on`),
    ...ownRows("accounts", t.userId),
  ],
).enableRLS();

export const importSourceEnum = pgEnum("import_source", [
  "commsec_transactions_csv",
  "commsec_contract_note",
  "commsec_holdings_csv",
  "commsec_statement_pdf",
]);
export const importStatusEnum = pgEnum("import_status", ["previewed", "committed", "failed"]);

/** One uploaded file or email. Its hash stops the same file being imported twice. */
export const importBatches = pgTable(
  "import_batches",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    source: importSourceEnum("source").notNull(),
    fileName: text("file_name"),
    fileSha256: text("file_sha256").notNull(),
    status: importStatusEnum("status").notNull().default("previewed"),
    rowCount: integer("row_count"),
    error: text("error"),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("import_batches_user_file_uq").on(t.userId, t.fileSha256),
    check("import_batches_sha256_format", sql`file_sha256 ~ '^[0-9a-f]{64}$'`),
    check("import_batches_committed_at", sql`(status = 'committed') = (committed_at is not null)`),
    ...ownRows("import_batches", t.userId),
  ],
).enableRLS();

export const transactionTypeEnum = pgEnum("transaction_type", [
  "buy",
  "sell",
  "deposit",
  "withdrawal",
  "dividend",
  "fee",
  "interest",
  "split",
  "takeover",
  "capital_return",
  "demerger",
  "rights_sale",
]);

/**
 * One event in an account. Conventions (the finance library relies on them):
 * - `amount` is the gross cash amount in `currency`, never negative; the type
 *   says which way it moves. For buy and sell it is quantity x price.
 * - `fees` (brokerage) are in `currency` and come on top of a buy and off a sale.
 * - `fx_rate`: 1 unit of `currency` = fx_rate units of the account's base
 *   currency, as charged by the broker; null when the currencies are the same.
 * - split: holders of `split_from` shares receive `split_to` shares.
 * - takeover (scrip for scrip): `quantity` of `security_id` is exchanged for
 *   `related_quantity` of `related_security_id`, cost base carried over, plus any
 *   cash in `amount`; `price` is then the market value of each share received.
 * - capital_return: `amount` returned on the whole holding of `security_id`.
 * - rights_sale: net `amount` received for renounceable rights on `security_id`
 *   that were sold (or paid out when not taken up); the rights cost nothing.
 * - demerger: holders of `security_id` receive `related_quantity` of
 *   `related_security_id` in total; `cost_base_percent` of the original cost
 *   base moves to the new shares (as published by the company or the ATO);
 *   `demerger_rollover` false when roll-over was not chosen.
 * - dividend: `trade_date` is the pay date; `ex_date` the ex-dividend date, when known.
 */
export const transactions = pgTable(
  "transactions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    type: transactionTypeEnum("type").notNull(),
    tradeDate: date("trade_date").notNull(),
    settlementDate: date("settlement_date"),
    securityId: uuid("security_id").references(() => securities.id),
    quantity: numeric("quantity"),
    price: numeric("price"),
    amount: numeric("amount"),
    currency: currencyCode("currency").notNull(),
    fees: numeric("fees").notNull().default("0"),
    fxRate: numeric("fx_rate"),
    /** Australian dividends: percentage franked (0-100) and the franking credit amount. */
    frankingPercent: numeric("franking_percent"),
    frankingCredit: numeric("franking_credit"),
    withholdingTax: numeric("withholding_tax"),
    splitFrom: numeric("split_from"),
    splitTo: numeric("split_to"),
    relatedSecurityId: uuid("related_security_id").references(() => securities.id),
    relatedQuantity: numeric("related_quantity"),
    /** Demergers: percentage (0-100) of the original cost base moved to the demerged company. */
    costBasePercent: numeric("cost_base_percent"),
    /** Demergers: whether demerger roll-over was chosen (null means yes, the usual case). */
    demergerRollover: boolean("demerger_rollover"),
    /** Dividends: ex-dividend date, when known; returns date the payout here (trade_date is the pay date). */
    exDate: date("ex_date"),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id, { onDelete: "set null" }),
    /** Broker reference (CommSec contract note or reference number) for duplicate detection. */
    externalReference: text("external_reference"),
    notes: text("notes"),
    ...timestamps(),
  },
  (t) => [
    index("transactions_account_date_idx").on(t.accountId, t.tradeDate),
    index("transactions_user_security_idx").on(t.userId, t.securityId),
    uniqueIndex("transactions_account_reference_uq").on(t.accountId, t.type, t.externalReference).where(sql`external_reference is not null`),
    check("transactions_currency_format", currencyCheck("currency")),
    check(
      "transactions_non_negative",
      sql`coalesce(amount, 0) >= 0 and fees >= 0 and coalesce(price, 0) >= 0 and coalesce(franking_credit, 0) >= 0 and coalesce(withholding_tax, 0) >= 0`,
    ),
    check("transactions_fx_rate_positive", sql`fx_rate is null or fx_rate > 0`),
    check("transactions_franking_range", sql`franking_percent is null or (franking_percent >= 0 and franking_percent <= 100)`),
    check("transactions_settles_after_trade", sql`settlement_date is null or settlement_date >= trade_date`),
    check(
      "transactions_shape",
      // type::text: comparing to text lets one migration add enum values and use them here.
      sql`case type::text
        when 'buy' then security_id is not null and quantity > 0 and price is not null and amount is not null
        when 'sell' then security_id is not null and quantity > 0 and price is not null and amount is not null
        when 'deposit' then security_id is null and amount > 0
        when 'withdrawal' then security_id is null and amount > 0
        when 'interest' then security_id is null and amount > 0
        when 'fee' then amount > 0
        when 'dividend' then security_id is not null and amount > 0
        when 'split' then security_id is not null and split_from > 0 and split_to > 0 and amount is null
        when 'takeover' then security_id is not null and related_security_id is not null and related_security_id <> security_id
          and quantity > 0 and related_quantity > 0
        when 'capital_return' then security_id is not null and coalesce(amount > 0, false)
        when 'rights_sale' then security_id is not null and coalesce(amount > 0, false)
        when 'demerger' then security_id is not null and coalesce(related_security_id <> security_id, false)
          and coalesce(related_quantity > 0, false) and coalesce(cost_base_percent between 0 and 100, false) and amount is null
      end`,
    ),
    check("transactions_cost_base_percent_only_demergers", sql`type::text = 'demerger' or cost_base_percent is null`),
    check("transactions_demerger_rollover_only_demergers", sql`type::text = 'demerger' or demerger_rollover is null`),
    check("transactions_ex_date_only_dividends", sql`ex_date is null or (type::text = 'dividend' and ex_date <= trade_date)`),
    check("transactions_franking_only_dividends", sql`type = 'dividend' or (franking_percent is null and franking_credit is null)`),
    ...ownRows("transactions", t.userId),
  ],
).enableRLS();
