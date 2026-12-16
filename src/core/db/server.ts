import { createDb, type Db } from "./client";

let shared: Db | null = null;

/** True when DATABASE_URL is set (pages show a setup message otherwise). */
export function databaseConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.DATABASE_URL?.trim());
}

/** One connection pool per server process, shared by pages and server actions. */
export function getDb(): Db {
  shared ??= createDb();
  return shared;
}
