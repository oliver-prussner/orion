/**
 * Loads one quarter of SEC's Financial Statement Data Sets into the universe
 * store (issue #241). Run by .github/workflows/sec-fsds.yml after it has
 * downloaded and unzipped the quarter into FSDS_DIR; skipped otherwise. Runs
 * as a Vitest file so it can use the app's own modules.
 *
 * The repository is public, so the log prints counts only, never a company or
 * a figure.
 */
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDb } from "@/core/db/client";
import { universeRepository } from "@/core/db/repositories/universe";
import { readFsdsFilings, selectFsdsFigures } from "@/core/marketdata";
import { universeDataSetConcepts } from "@/core/research/universe";

const dir = process.env.FSDS_DIR;
/** Supabase's free plan stops writes at 500 MB; stop well short of it. */
const MAX_DATABASE_MB = Number(process.env.FSDS_MAX_DATABASE_MB ?? "400");

const lines = (file: string) => createInterface({ input: createReadStream(join(dir ?? "", file), { encoding: "utf8" }), crlfDelay: Infinity });

describe.runIf(dir)("SEC financial statement data set import", () => {
  it("stores the quarter's annual-report figures with their filing dates", { timeout: 30 * 60_000 }, async () => {
    const db = createDb();
    const sizeMb = async () => {
      const [row] = await db.execute<{ mb: number }>(sql`select (pg_database_size(current_database()) / 1048576)::int as mb`);
      return Number(row?.mb ?? 0);
    };
    const before = await sizeMb();
    console.log(`Database size before: ${before} MB (limit ${MAX_DATABASE_MB} MB).`);
    expect(before, "database too close to the free plan's size limit").toBeLessThan(MAX_DATABASE_MB);

    const { filings, skipped } = await readFsdsFilings(lines("sub.txt"));
    const selection = await selectFsdsFigures(lines("num.txt"), filings, universeDataSetConcepts());
    console.log(`Annual reports: ${filings.size} (${skipped} without dates left out). num.txt rows read: ${selection.rows}. Figures kept: ${selection.figures.length}. Values not plain decimals: ${selection.badValues}.`);

    const universe = universeRepository(db);
    const now = new Date();
    await universe.ensureCompanies([...filings.values()].map((f) => ({ cik: f.cik, name: f.name })), now);
    const saved = await universe.saveFiledFigures(selection.figures, now);
    const summary = await universe.filedSummary();
    console.log(`New figures: ${saved.inserted}. Frames figures given a filing date: ${saved.dated}. Dated figures stored: ${summary.figures}, latest filing ${summary.latestFiledOn ?? "none"}.`);
    console.log(`Database size after: ${await sizeMb()} MB.`);
    expect(saved.inserted + saved.dated).toBeLessThanOrEqual(selection.figures.length);
  });
});
