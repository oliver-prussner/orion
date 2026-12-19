import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";
import { migratedDatabase } from "./integration/db/test-database";

/**
 * Builds the migrated test database once per run and saves it as a PGlite data
 * directory; each test file then loads a fresh copy instead of replaying every
 * migration (about 2 s each, 60+ times a run). Built from the migrations in this
 * checkout, so it can never be stale.
 */
export default async function setup(project: TestProject) {
  const dir = mkdtempSync(join(tmpdir(), "orion-pglite-"));
  const file = join(dir, "migrated.tar");
  const { client } = await migratedDatabase();
  const dump = await client.dumpDataDir("none");
  writeFileSync(file, Buffer.from(await dump.arrayBuffer()));
  await client.close();
  project.provide("migratedDatabaseFile", file);
  return () => rmSync(dir, { recursive: true, force: true });
}

declare module "vitest" {
  export interface ProvidedContext {
    migratedDatabaseFile: string;
  }
}
