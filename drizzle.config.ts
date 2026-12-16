import { defineConfig } from "drizzle-kit";

// Migrations are generated from src/core/db/schema with `npm run db:generate`
// and committed to drizzle/. `npm run db:migrate` applies them to DATABASE_URL.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/core/db/schema/index.ts",
  out: "./drizzle",
  // Supabase owns the auth schema and its roles; Orion only manages public.
  schemaFilter: ["public"],
  entities: { roles: { provider: "supabase" } },
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
  verbose: true,
});
