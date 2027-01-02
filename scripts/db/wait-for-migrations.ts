/**
 * Last step of a production build on Vercel (D-194): holds the new version back
 * until the live database has every migration the new code expects. Until then
 * visitors stay on the old version, which the old database still fits. If the
 * migrations have not landed when the time is up, the build fails and the old
 * version simply stays; redeploy once they have.
 *
 * Any other build (preview, CI, a laptop) skips the check.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { encodeDatabaseUrlPassword } from "../../src/lib/database-url.ts";
import { waitForMigrations, type JournalEntry } from "./pending-migrations.ts";

const MINUTE = 60_000;

async function main(): Promise<number> {
  if (process.env.VERCEL_ENV !== "production") {
    console.log("Not a production build: database migrations are not checked.");
    return 0;
  }
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn("DATABASE_URL is not set for this build, so its migrations could not be checked.");
    return 0;
  }
  const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: JournalEntry[] };
  const client = postgres(encodeDatabaseUrlPassword(url), { max: 1, prepare: false, connect_timeout: 10, onnotice: () => {} });
  try {
    const result = await waitForMigrations({
      entries: journal.entries,
      lastApplied: async () => {
        const [table] = await client`select to_regclass('drizzle.__drizzle_migrations') is not null as there`;
        if (!table?.there) return null;
        const [row] = await client`select max(created_at)::text as last from drizzle.__drizzle_migrations`;
        return row?.last ? Number(row.last) : null;
      },
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log: (line) => console.log(line),
      everyMs: MINUTE / 4,
      forMs: 20 * MINUTE,
      unreachableMs: 3 * MINUTE,
    });
    return result === "missing" ? 1 : 0;
  } finally {
    await client.end({ timeout: 5 });
  }
}

process.exitCode = await main();
