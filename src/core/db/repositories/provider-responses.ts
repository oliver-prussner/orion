import { and, desc, eq, gte, sql } from "drizzle-orm";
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
          .select({ id: providerResponses.id, bodySha256: providerResponses.bodySha256, body: providerResponses.body, contentType: providerResponses.contentType, licence: providerResponses.licence, retrievedAt: providerResponses.retrievedAt })
          .from(providerResponses)
          .where(and(eq(providerResponses.provider, entry.provider), eq(providerResponses.requestKey, entry.requestKey)))
          .orderBy(desc(providerResponses.retrievedAt))
          .limit(1)
          .for("update");
        const same = latest && latest.bodySha256 === bodySha256 && latest.body === entry.body && latest.contentType === entry.contentType && latest.licence === entry.licence;
        if (same && entry.retrievedAt >= latest.retrievedAt) {
          const [row] = await tx.update(providerResponses).set({ retrievedAt: entry.retrievedAt, request: entry.request, firstRetrievedAt: sql`coalesce(${providerResponses.firstRetrievedAt}, ${providerResponses.retrievedAt})` }).where(eq(providerResponses.id, latest.id)).returning();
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

function toStored(row: typeof providerResponses.$inferSelect): StoredRawResponse {
  return {
    provider: row.provider,
    requestKey: row.requestKey,
    request: row.request,
    contentType: row.contentType,
    body: row.body,
    bodySha256: row.bodySha256,
    licence: row.licence,
    retrievedAt: row.retrievedAt,
  };
}
