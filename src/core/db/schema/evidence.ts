import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { authenticatedRole, authUid } from "drizzle-orm/supabase";
import { id, timestamps } from "./columns";
import { users } from "./core";
import { licenceEnum, securities } from "./market";

// Source and evidence store (D-007, PRODUCT_SPEC §3, ARCHITECTURE §3-4).
// User-owned: a user reads and writes only their own sources and claims.

const ownRows = (table: string, userId: unknown) => {
  const own = sql`${userId} = ${authUid}`;
  return [
    pgPolicy(`${table}_select_own`, { for: "select", to: authenticatedRole, using: own }),
    pgPolicy(`${table}_insert_own`, { for: "insert", to: authenticatedRole, withCheck: own }),
    pgPolicy(`${table}_update_own`, { for: "update", to: authenticatedRole, using: own, withCheck: own }),
    pgPolicy(`${table}_delete_own`, { for: "delete", to: authenticatedRole, using: own }),
  ];
};

/** Kinds of source, in the priority order of PRODUCT_SPEC §3. */
export const sourceTypeEnum = pgEnum("source_type", [
  "annual_report",
  "half_year_report",
  "quarterly_report",
  "financial_statements",
  "regulatory_filing",
  "company_announcement",
  "investor_presentation",
  "earnings_call",
  "government_publication",
  "broker_research",
  "news",
  "website",
  "data_provider",
  "other",
]);

/** The eight evidence categories (PRODUCT_SPEC §3). Never merged. */
export const evidenceCategoryEnum = pgEnum("evidence_category", [
  "verified_fact",
  "company_reported",
  "company_guidance",
  "analyst_consensus",
  "external_opinion",
  "orion_assumption",
  "analytical_inference",
  "speculation",
]);

export const claimStatusEnum = pgEnum("claim_status", ["current", "outdated", "conflicting", "unverified"]);

export const sources = pgTable(
  "sources",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: sourceTypeEnum("type").notNull(),
    title: text("title").notNull(),
    publisher: text("publisher").notNull(),
    url: text("url"),
    /** Path of the stored copy in the private "sources" storage bucket: <user_id>/<sha256>.<ext>. */
    storagePath: text("storage_path"),
    contentType: text("content_type"),
    byteSize: bigint("byte_size", { mode: "number" }),
    /** SHA-256 of the stored document, used to spot duplicates and changes. */
    contentSha256: text("content_sha256"),
    publishedOn: date("published_on"),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }).notNull(),
    /** Reporting or financial period the source covers, as the source states it (e.g. "FY2026"). */
    periodCovered: text("period_covered"),
    securityId: uuid("security_id").references(() => securities.id),
    licence: licenceEnum("licence").notNull().default("personal"),
    ...timestamps(),
  },
  (t) => [
    check("sources_location", sql`url is not null or storage_path is not null`),
    check("sources_sha256_format", sql`content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'`),
    check("sources_stored_copy", sql`storage_path is null or (content_sha256 is not null and byte_size is not null and content_type is not null)`),
    uniqueIndex("sources_user_content_uq").on(t.userId, t.contentSha256).where(sql`content_sha256 is not null`),
    index("sources_user_security_idx").on(t.userId, t.securityId),
    ...ownRows("sources", t.userId),
  ],
);

export const claims = pgTable(
  "claims",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    category: evidenceCategoryEnum("category").notNull(),
    /** Required for factual categories (1-5); optional for assumptions, inferences and speculation. */
    sourceId: uuid("source_id").references(() => sources.id, { onDelete: "restrict" }),
    /** Supporting excerpt quoted from the source. */
    excerpt: text("excerpt"),
    /** Page number of the excerpt in the source document, where known. */
    page: integer("page"),
    /** Financial period the claim is about (e.g. "FY2026"), where relevant. */
    period: text("period"),
    /** A machine-readable reported figure ({ line, value, unit, currency }) for the statement audit (issue #239). */
    figure: jsonb("figure").$type<{ line: string; value: string; unit: string; currency: string }>(),
    status: claimStatusEnum("status").notNull().default("current"),
    securityId: uuid("security_id").references(() => securities.id),
    ...timestamps(),
  },
  (t) => [
    check(
      "claims_factual_needs_source",
      sql`source_id is not null or category in ('orion_assumption', 'analytical_inference', 'speculation')`,
    ),
    check("claims_text_not_blank", sql`length(btrim(text)) > 0`),
    check("claims_page_positive", sql`page is null or page > 0`),
    index("claims_user_security_idx").on(t.userId, t.securityId),
    index("claims_source_idx").on(t.sourceId),
    ...ownRows("claims", t.userId),
  ],
);
