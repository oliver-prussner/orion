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
  return drizzle(sql, { schema });
}

export type Db = ReturnType<typeof createDb>;
