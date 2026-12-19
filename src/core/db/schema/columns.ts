import { sql } from "drizzle-orm";
import { char, customType, timestamp, uuid } from "drizzle-orm/pg-core";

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

/** Binary data (Postgres bytea). */
export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  // postgres.js sends a Buffer as bytea; a plain Uint8Array would be sent as an array.
  toDriver: (value) => Buffer.from(value.buffer, value.byteOffset, value.byteLength),
  fromDriver: (value) => new Uint8Array(value),
});
