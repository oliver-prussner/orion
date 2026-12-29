/**
 * Tries the search behind `search_us_filings` (D-135) on public questions and
 * shows what comes back, since SEC cannot be reached from this repository's
 * cloud sessions. Skipped in normal test runs; runs
 * with the "Backtest" workflow, part "search". Well-known companies only,
 * chosen for the test and not followed by anyone.
 */
import { describe, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { findFilingMentionsHandler } from "@/core/jobs/handlers/find-filing-mentions";
import type { JobContext } from "@/core/jobs/runner";
import { searchFilings } from "@/core/sources/filing-search";
import { readWebPage } from "@/core/sources/web-page";

const secUserAgent = process.env.SEC_USER_AGENT || "Orion backtest (private, non-commercial research tool)";

describe.skipIf(!process.env.RUN_SEARCH_REHEARSAL)("filing search", () => {
  it("answer real questions", { timeout: 300_000 }, async () => {
    const show = async (name: string, run: () => Promise<unknown>) => {
      const started = Date.now();
      const out = await run().then((r) => JSON.stringify(r).slice(0, 1200), (e: unknown) => String(e));
      console.log(`  ${name} (${Date.now() - started} ms): ${out}`);
    };
    await show("filings, phrase", () => searchFilings({ words: '"cocoa prices" hedging', forms: ["10-K"], from: "2025-01-01" }, { secUserAgent }));
    await show("filings, ticker", () => searchFilings({ words: '"cocoa"', company: "HSY", from: "2025-01-01" }, { secUserAgent }));
    await show("filings, name", () => searchFilings({ words: '"cocoa"', company: "Hershey", from: "2025-01-01" }, { secUserAgent }));
    await show("open the first", async () => {
      const [first] = (await searchFilings({ words: '"cocoa"', company: "HSY", forms: ["10-K"] }, { secUserAgent })).results;
      const page = await readWebPage(first!.url, { find: ["cocoa"], secUserAgent });
      return { parts: page.parts, found: "found" in page ? page.found.length : 0 };
    });
  });
});

/** The daily check for who names a followed company (D-136), on well-known companies and with nothing stored. */
describe.skipIf(!process.env.RUN_SEARCH_REHEARSAL)("filings naming another company", () => {
  it("shows who names a few well-known companies in a week", { timeout: 400_000 }, async () => {
    const names = ["BlueScope Steel Limited", "James Hardie Industries PLC", "COMPUTERSHARE LIMITED", "Lynas Rare Earths Limited", "Orica Limited", "XERO LIMITED", "Crocs, Inc.", "Trex Company, Inc.", "Block, Inc.", "Universal Display Corporation", "BHP Group Limited", "Woodside Energy Group Ltd", "Telix Pharmaceuticals Limited"];
    for (const weeksAgo of [0, 7]) {
      const stored: ProviderEvent[] = [];
      const steps: string[] = [];
      const handler = findFilingMentionsHandler({
        now: () => new Date(Date.now() - weeksAgo * 7 * 86_400_000),
        targets: async () => names.map((name) => ({ id: name, name, ticker: "-", exchangeCode: "ASX" })),
        search: (q) => searchFilings(q, { secUserAgent }),
        lines: async (url, words) => {
          const page = await readWebPage(url, { find: [words], secUserAgent });
          return "found" in page ? page.found.map((f) => f.line) : [];
        },
        events: {
          known: async () => new Set<string>(),
          record: async (_source, events) => {
            stored.push(...events);
            return events.length;
          },
        },
      });
      const ctx = { job: {}, step: async <T,>(key: string, fn: () => Promise<T>) => { const r = await fn(); steps.push(`${key}: ${JSON.stringify(r)}`); return r; } } as unknown as JobContext;
      const started = Date.now();
      console.log(`  mentions, ${weeksAgo} weeks ago: ${JSON.stringify(await handler(ctx))} in ${Date.now() - started} ms`);
      for (const s of steps) console.log(`  mentions step ${s}`);
      for (const e of stored) console.log(`  mentions found ${e.occurredOn} ${e.title}`);
    }
  });
});
