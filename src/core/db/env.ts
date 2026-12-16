import { z } from "zod";
import { encodeDatabaseUrlPassword } from "@/lib/database-url";

const DatabaseEnv = z.object({
  DATABASE_URL: z
    .string({ error: "DATABASE_URL is not set. Add it to .env.local (see docs/ARCHITECTURE.md §10)." })
    .regex(/^\s*postgres(ql)?:\/\//, "DATABASE_URL must be a postgres:// connection string")
    .transform(encodeDatabaseUrlPassword),
});

/** Reads and validates database settings. Server only: never expose DATABASE_URL to the browser. */
export function readDatabaseEnv(env: Record<string, string | undefined> = process.env) {
  return DatabaseEnv.parse(env);
}
