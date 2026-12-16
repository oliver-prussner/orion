import { and, desc, eq, gte } from "drizzle-orm";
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
    async save(entry: NewRawResponse): Promise<StoredRawResponse> {
      const bodySha256 = await sha256Hex(entry.body);
      const [row] = await db
        .insert(providerResponses)
        .values({ ...entry, bodySha256 })
        .returning();
      if (!row) throw new Error("provider_responses insert returned no row");
      return toStored(row);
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
