import { sql } from "drizzle-orm";
import { char, timestamp, uuid } from "drizzle-orm/pg-core";

/** Primary key used by every table (ARCHITECTURE §4). */
export const id = () => uuid("id").primaryKey().defaultRandom();

/** created_at / updated_at in UTC. updated_at is maintained by a database trigger. */
export const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** ISO 4217 code such as AUD. Values are checked against the finance library's list in code. */
export const currencyCode = (name: string) => char(name, { length: 3 });

/** SQL check that a currency column is three upper-case letters. */
export const currencyCheck = (column: string) => sql.raw(`${column} ~ '^[A-Z]{3}$'`);
