/**
 * Quality snapshot (output check on real data): runs every read-only Orion
 * connector tool for the licence holder, as their Claude would see it, and
 * writes the answers to QUALITY_OUT as JSON. Run by
 * .github/workflows/quality-snapshot.yml, which encrypts the file to a public
 * key given at dispatch before uploading it; skipped otherwise.
 *
 * Everything runs inside one READ ONLY transaction that is rolled back, so
 * nothing in the database can change. The repository is public: the log
 * prints tool names and pass or fail only, never a company or a figure.
 */
import { writeFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createDb } from "@/core/db/client";
import { licenceHolderId } from "@/core/db/repositories/users";
import { ORION_TOOLS } from "@/core/ai/tools/orion-tools";
import type { ToolDatabase } from "@/core/ai/tools/types";

const out = process.env.QUALITY_OUT;
const ORIGIN = "https://orion-wmoa.vercel.app";

class Rollback extends Error {}

describe.runIf(out)("quality snapshot", () => {
  it("collects every read-only tool's answer for the licence holder", { timeout: 10 * 60_000 }, async () => {
    const db = createDb();
    const userId = await licenceHolderId(db);
    expect(userId, "no user in this database").toBeTruthy();
    const results: Record<string, unknown> = {};
    const log: string[] = [];
    try {
      await db.transaction(async (tx) => {
        await tx.execute(sql`set transaction read only`);
        const ctx = { db: tx as unknown as ToolDatabase, userId: userId!, origin: ORIGIN, now: new Date() };
        const call = async (key: string, name: string, input: Record<string, unknown>) => {
          const tool = ORION_TOOLS.find((t) => t.name === name);
          if (!tool) return;
          try {
            const parsed = tool.input.parse(input);
            results[key] = await tool.run(ctx, parsed);
            log.push(`${key}: ok`);
          } catch (error) {
            results[key] = { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
            log.push(`${key}: error`);
          }
        };
        for (const tool of ORION_TOOLS.filter((t) => t.readOnly)) {
          if (tool.input.safeParse({}).success) await call(tool.name, tool.name, {});
        }
        // Per-company detail for every scored or researched company.
        const refs = new Set<string>();
        const collect = (value: unknown) => {
          if (Array.isArray(value)) value.forEach(collect);
          else if (value && typeof value === "object") {
            for (const [k, v] of Object.entries(value)) {
              if (k === "security" && typeof v === "string" && /^[A-Z]+:[A-Z0-9.]+$/.test(v)) refs.add(v);
              else collect(v);
            }
          }
        };
        collect(results.get_scores);
        collect(results.list_research);
        collect(results.get_portfolio);
        for (const ref of refs) {
          await call(`explain_score quality ${ref}`, "explain_score", { security: ref, kind: "quality" });
          await call(`explain_score opportunity ${ref}`, "explain_score", { security: ref, kind: "opportunity" });
          await call(`get_valuations ${ref}`, "get_valuations", { security: ref });
          await call(`get_research ${ref}`, "get_research", { security: ref });
        }
        throw new Rollback();
      });
    } catch (error) {
      // Kept out of the public log: a database error can quote values.
      if (!(error instanceof Rollback)) results.failed = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    writeFileSync(out!, JSON.stringify(results, null, 1));
    const errors = log.filter((l) => l.endsWith("error")).length;
    expect(results.failed, "the snapshot stopped early; the reason is in the encrypted file").toBeUndefined();
    console.log(`Tools answered: ${log.length - errors}. Tools that failed: ${errors}.`);
  });
});
