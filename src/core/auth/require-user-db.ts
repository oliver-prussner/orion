import { databaseConfigured, getDb } from "@/core/db/server";
import type { Db } from "@/core/db/client";
import { signedInUser } from "./server";

export interface UserDb {
  readonly ok: true;
  readonly db: Db;
  readonly user: { id: string; email: string };
}

export interface UserDbFailure {
  readonly ok: false;
  readonly reason: "no_database" | "signed_out";
  /** Plain sentence for the page or form, safe to show. */
  readonly message: string;
}

export const NO_DATABASE_MESSAGE = "The database is not connected in this environment, so there is nothing to show yet.";
export const SIGNED_OUT_MESSAGE = "Please sign in again.";

/**
 * The one preamble for pages and server actions (#245): the database must be
 * configured and the request must carry a verified, allow-listed user. Fails
 * closed: any other state gives no database handle at all, so a caller cannot
 * reach data by mistake. Callers map the failure to their own shape (a notice,
 * an error state, a redirect).
 */
export async function requireUserDb(env: Record<string, string | undefined> = process.env): Promise<UserDb | UserDbFailure> {
  if (!databaseConfigured(env)) return { ok: false, reason: "no_database", message: NO_DATABASE_MESSAGE };
  const user = await signedInUser(env);
  if (!user) return { ok: false, reason: "signed_out", message: SIGNED_OUT_MESSAGE };
  return { ok: true, db: getDb(), user };
}
