import { gunzipSync, gzipSync } from "node:zlib";
import { and, asc, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { sha256Hex } from "@/lib/sha256";
import {
  type NewRawResponse,
  type RawResponseStore,
  type StoredRawResponse,
} from "@/core/marketdata/raw-store";
import * as schema from "../schema";
import { providerResponses } from "../schema";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Database-backed raw-response store. Server-only: the table has row-level
 * security with no policies, so this must run on the server connection.
 * Provider data is reference data, not user-owned, so there is no user_id.
 */
export function providerResponsesRepository(db: Database): RawResponseStore {
  return {
    /**
     * Stores a response as received. When the latest stored response for the
     * same request has exactly the same body (same SHA-256 and bytes), the body
     * is not stored again: that row's `retrieved_at` moves forward and
     * `first_retrieved_at` keeps when it was first seen (issue #257).
     */
    async save(entry: NewRawResponse): Promise<StoredRawResponse> {
      const bodySha256 = await sha256Hex(entry.body);
      return db.transaction(async (tx) => {
        const [latest] = await tx
          .select({ id: providerResponses.id, bodySha256: providerResponses.bodySha256, body: providerResponses.body, bodyGzip: providerResponses.bodyGzip, contentType: providerResponses.contentType, licence: providerResponses.licence, retrievedAt: providerResponses.retrievedAt })
          .from(providerResponses)
          .where(and(eq(providerResponses.provider, entry.provider), eq(providerResponses.requestKey, entry.requestKey)))
          .orderBy(desc(providerResponses.retrievedAt))
          .limit(1)
          .for("update");
        const same = latest && latest.bodySha256 === bodySha256 && bodyText(latest) === entry.body && latest.contentType === entry.contentType && latest.licence === entry.licence;
        if (same && entry.retrievedAt >= latest.retrievedAt) {
          const [row] = await tx.update(providerResponses).set({ body: entry.body, bodyGzip: null, retrievedAt: entry.retrievedAt, request: entry.request, firstRetrievedAt: sql`coalesce(${providerResponses.firstRetrievedAt}, ${providerResponses.retrievedAt})` }).where(eq(providerResponses.id, latest.id)).returning();
          if (!row) throw new Error("provider_responses update returned no row");
          return toStored(row);
        }
        const [row] = await tx
          .insert(providerResponses)
          .values({ ...entry, bodySha256 })
          .returning();
        if (!row) throw new Error("provider_responses insert returned no row");
        return toStored(row);
      });
    },

    async findLatest(provider, requestKey, notBefore) {
      const [row] = await db
        .select()
        .from(providerResponses)
        .where(
          and(
            eq(providerResponses.provider, provider),
            eq(providerResponses.requestKey, requestKey),
            gte(providerResponses.retrievedAt, notBefore),
          ),
        )
        .orderBy(desc(providerResponses.retrievedAt))
        .limit(1);
      return row ? toStored(row) : null;
    },
  };
}

export interface ResponseBody {
  readonly body: string;
  readonly bodySha256: string;
  readonly retrievedAt: Date;
}

/** The different requests a provider answered since a moment, for limits a plan sets on different shares. */
export async function requestKeysSince(db: Database, provider: string, since: Date): Promise<string[]> {
  const rows = await db.selectDistinct({ requestKey: providerResponses.requestKey }).from(providerResponses).where(and(eq(providerResponses.provider, provider), gte(providerResponses.retrievedAt, since)));
  return rows.map((r) => r.requestKey);
}

/** Every different body kept for one request, oldest first. */
export async function responseBodies(db: Database, provider: string, requestKey: string): Promise<ResponseBody[]> {
  const rows = await db
    .select({ body: providerResponses.body, bodyGzip: providerResponses.bodyGzip, bodySha256: providerResponses.bodySha256, retrievedAt: providerResponses.retrievedAt })
    .from(providerResponses)
    .where(and(eq(providerResponses.provider, provider), eq(providerResponses.requestKey, requestKey)))
    .orderBy(asc(providerResponses.retrievedAt));
  return rows.map((r) => ({ body: bodyText(r), bodySha256: r.bodySha256, retrievedAt: r.retrievedAt }));
}

/** The body as received, from the text or the compressed copy. */
function bodyText(row: { body: string | null; bodyGzip: Uint8Array | null }): string {
  if (row.body !== null) return row.body;
  if (row.bodyGzip === null) throw new Error("provider_responses row has no body");
  return gunzipSync(row.bodyGzip).toString("utf8");
}

/** Bodies shorter than this stay as text. */
const COMPRESS_FROM_BYTES = 4_000;

/**
 * Compresses the bodies of responses last received before `before` (issue
 * #257: the raw store is the fastest-growing table). Nothing is lost: each
 * compressed copy is checked against the original before the text is cleared,
 * and readers decompress transparently. Returns how many rows were compressed.
 *
 * Left as text: short bodies, which gain nothing, and the newest SEC filing
 * list of each company, which `secReportDates` reads inside the database. Bodies
 * run to 5 MB, so they are read one at a time.
 */
export async function compressOldProviderResponses(db: Database, before: Date, limit: number): Promise<number> {
  const due = await db
    .select({ id: providerResponses.id })
    .from(providerResponses)
    .where(
      and(
        lt(providerResponses.retrievedAt, before),
        isNotNull(providerResponses.body),
        sql`octet_length(${providerResponses.body}) >= ${COMPRESS_FROM_BYTES}`,
        sql`(${providerResponses.requestKey} not like 'submissions/%' or exists (
          select 1 from provider_responses newer
          where newer.provider = ${providerResponses.provider} and newer.request_key = ${providerResponses.requestKey} and newer.retrieved_at > ${providerResponses.retrievedAt}))`,
      ),
    )
    .orderBy(asc(providerResponses.retrievedAt))
    .limit(limit);
  let done = 0;
  for (const { id } of due) {
    const [row] = await db.select({ id: providerResponses.id, body: providerResponses.body, retrievedAt: providerResponses.retrievedAt }).from(providerResponses).where(eq(providerResponses.id, id));
    // Received again since the list was made: it is in use, so leave it.
    if (!row || row.body === null || row.retrievedAt >= before) continue;
    const gzip = new Uint8Array(gzipSync(Buffer.from(row.body, "utf8"), { level: 9 }));
    if (gunzipSync(gzip).toString("utf8") !== row.body) throw new Error(`compressed body of ${row.id} does not round-trip`);
    const updated = await db
      .update(providerResponses)
      .set({ body: null, bodyGzip: gzip })
      .where(and(eq(providerResponses.id, row.id), isNotNull(providerResponses.body)))
      .returning({ id: providerResponses.id });
    done += updated.length;
  }
  return done;
}

function toStored(row: typeof providerResponses.$inferSelect): StoredRawResponse {
  return {
    provider: row.provider,
    requestKey: row.requestKey,
    request: row.request,
    contentType: row.contentType,
    body: bodyText(row),
    bodySha256: row.bodySha256,
    licence: row.licence,
    retrievedAt: row.retrievedAt,
  };
}
