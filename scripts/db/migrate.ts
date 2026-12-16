/**
 * Applies the committed migrations in drizzle/ to DATABASE_URL and reports any
 * failure in full. Used instead of `drizzle-kit migrate`, which hides the
 * database's error message. Same bookkeeping table (drizzle.__drizzle_migrations).
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { encodeDatabaseUrlPassword } from "../../src/lib/database-url.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const client = postgres(encodeDatabaseUrlPassword(url), { max: 1, prepare: false, onnotice: () => {} });
try {
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  const rows = await client`select count(*)::int as applied from drizzle.__drizzle_migrations`;
  console.log(`Migrations up to date: ${rows[0]?.applied ?? 0} applied.`);
} catch (error) {
  // Report the database's own explanation; never the connection string.
  const cause = (error as { cause?: unknown }).cause ?? error;
  const e = cause as { message?: string; code?: string; detail?: string; hint?: string; where?: string; query?: string };
  console.error(`Migration failed: ${e.message ?? String(cause)}`);
  for (const key of ["code", "detail", "hint", "where"] as const) if (e[key]) console.error(`  ${key}: ${e[key]}`);
  const query = (error as { query?: string }).query;
  if (query) console.error(`  statement: ${query.slice(0, 500)}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
