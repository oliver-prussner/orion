import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { readDatabaseEnv } from "./env";
import * as schema from "./schema";

/**
 * Server-side database connection. This connection is the database owner and
 * bypasses row-level security, so it is for server code and jobs only; every
 * repository function must still filter by user_id (CLAUDE.md §4, issue #12).
 */
export function createDb(url = readDatabaseEnv().DATABASE_URL) {
  // prepare: false is required by Supabase's transaction pooler and harmless elsewhere.
  const sql = postgres(url, { prepare: false, max: 5 });
  const db = drizzle(sql, { schema });
  serializeDatesInRawSql(sql.options.serializers);
  return db;
}

/** Postgres type ids for timestamptz, timestamp, date and time. */
const DATE_TYPES = ["1184", "1114", "1082", "1083"] as const;

/**
 * Drizzle makes postgres.js pass date and time values through untouched,
 * because its own columns convert them to strings first. A JavaScript Date
 * interpolated into a raw sql`` query (the job runner's claim query, for
 * example) then reaches postgres.js as a Date and fails with
 * ERR_INVALID_ARG_TYPE. This sends such a Date as an ISO 8601 string and
 * leaves strings from Drizzle's columns as they are. Mutates the serializers.
 */
export function serializeDatesInRawSql(serializers: Record<string, (value: unknown) => unknown>): void {
  for (const type of DATE_TYPES) {
    const previous = serializers[type];
    serializers[type] = (value: unknown) => (value instanceof Date ? value.toISOString() : previous ? previous(value) : value);
  }
}

export type Db = ReturnType<typeof createDb>;
