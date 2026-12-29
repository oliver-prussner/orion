/**
 * Tries the search behind `search_us_filings` (D-135) on public questions and
 * shows what comes back, since SEC cannot be reached from this repository's
 * cloud sessions. Skipped in normal test runs; runs
 * with the "Backtest" workflow, part "search". Well-known companies only,
 * chosen for the test and not followed by anyone.
 */
import { describe, it } from "vitest";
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

/**
 * How often other companies' US filings name an ASX or smaller US company, to
 * judge whether watching for it would tell anyone something or just add noise.
 */
describe.skipIf(!process.env.RUN_SEARCH_REHEARSAL)("filings naming another company", () => {
  it("shows who names a few well-known companies in 90 days", { timeout: 300_000 }, async () => {
    const names = ["BlueScope Steel", "James Hardie", "Cochlear Limited", "Computershare", "Ansell", "Lynas", "Orica", "Nufarm", "Audinate", "Catapult Sports", "Codan", "Xero", "Universal Display", "Crocs", "Trex Company"];
    const from = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    for (const name of names) {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      try {
        const { total, results } = await searchFilings({ words: `"${name}"`, forms: ["8-K", "10-K", "10-Q", "6-K", "20-F", "S-4"], from }, { secUserAgent });
        const others = results.filter((r) => !(r.company ?? "").toLowerCase().includes(name.toLowerCase().split(" ")[0]!));
        console.log(`  naming ${name}: ${total} documents; others: ${others.slice(0, 12).map((r) => `${(r.company ?? "").replace(/ \(.*/, "")} ${r.form} ${r.document?.slice(0, 40)}`).join(" | ")}`);
      } catch (error) {
        console.log(`  naming ${name}: ${String(error)}`);
      }
    }
  });
});
