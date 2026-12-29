/**
 * Tries the two free searches behind `search_filings_and_news` (D-135) on
 * public questions and shows what comes back, since neither can be reached
 * from this repository's cloud sessions. Skipped in normal test runs; runs
 * with the "Backtest" workflow, part "search". Well-known companies only,
 * chosen for the test and not followed by anyone.
 */
import { describe, it } from "vitest";
import { searchFilings, searchNews } from "@/core/sources/search";
import { readWebPage } from "@/core/sources/web-page";

const secUserAgent = process.env.SEC_USER_AGENT || "Orion backtest (private, non-commercial research tool)";

describe.skipIf(!process.env.RUN_SEARCH_REHEARSAL)("free searches", () => {
  it("answer real questions", { timeout: 300_000 }, async () => {
    const show = async (name: string, run: () => Promise<unknown>) => {
      const started = Date.now();
      const out = await run().then((r) => JSON.stringify(r).slice(0, 1200), (e: unknown) => String(e));
      console.log(`  ${name} (${Date.now() - started} ms): ${out}`);
    };
    await show("filings, phrase", () => searchFilings({ words: '"cocoa prices" hedging', forms: ["10-K"], from: "2025-01-01" }, { secUserAgent }));
    await show("filings, ticker", () => searchFilings({ words: '"cocoa"', company: "HSY", from: "2025-01-01" }, { secUserAgent }));
    await show("filings, name", () => searchFilings({ words: '"cocoa"', company: "Hershey" }, { secUserAgent }));
    await show("open the first", async () => {
      const [first] = (await searchFilings({ words: '"cocoa"', company: "HSY", forms: ["10-K"] }, { secUserAgent })).results;
      const page = await readWebPage(first!.url, { find: ["cocoa"], secUserAgent });
      return { parts: page.parts, found: "found" in page ? page.found.length : 0 };
    });
    await show("news, Australia", () => searchNews({ words: '"Qantas" profit', country: "australia", days: 90 }));
    await show("news, anywhere", () => searchNews({ words: '"Hershey" cocoa', days: 30 }));
    await show("news, small company", () => searchNews({ words: '"Kogan.com"', days: 90 }));
  });
});
