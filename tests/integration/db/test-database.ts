import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/core/db/schema";

const stubSql = readFileSync(fileURLToPath(new URL("./supabase-stub.sql", import.meta.url)), "utf8");
const migrationsFolder = fileURLToPath(new URL("../../../drizzle", import.meta.url));

/** A fresh in-memory Postgres with the Supabase stub and every Orion migration applied. */
export async function createTestDatabase() {
  const client = new PGlite();
  await client.exec(stubSql);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return { client, db };
}

/** Creates an auth user and the matching Orion user, as server code will on first sign-in. */
export async function createUser(client: PGlite, id: string, email: string) {
  await client.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
  await client.query("insert into public.users (id, email) values ($1, $2)", [id, email]);
}

/**
 * Runs `fn` as a signed-in Supabase user: role `authenticated` with the user's id
 * as the JWT subject, exactly what row-level security sees in production.
 */
export async function asUser<T>(client: PGlite, userId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return client.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await tx.exec("set local role authenticated");
    return fn(tx);
  });
}

/** Runs `fn` as a request with no signed-in user (role `anon`). */
export async function asAnonymous<T>(client: PGlite, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return client.transaction(async (tx) => {
    await tx.exec("set local role anon");
    return fn(tx);
  });
}
