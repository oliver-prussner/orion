/**
 * Prints DATABASE_URL with its password percent-encoded if needed, for shell
 * tools (psql, pg_dump) in workflows. Output goes to $GITHUB_ENV, never a log.
 */
import { encodeDatabaseUrlPassword } from "../../src/lib/database-url.ts";

process.stdout.write(encodeDatabaseUrlPassword(process.env.DATABASE_URL ?? ""));
