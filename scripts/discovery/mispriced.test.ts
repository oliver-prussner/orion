/**
 * The search for smaller US companies that look cheap and improving. Run by
 * .github/workflows/mispriced-search.yml after it has downloaded SEC's price
 * and size files into MISPRICED_SEARCH_DIR; skipped otherwise. Runs as a
 * Vitest file so it can use the app's own modules.
 *
 * The repository is public, so the log prints totals only, never a company.
 */
import { createReadStream, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import { createDb } from "@/core/db/client";
import { ideasRepository } from "@/core/db/repositories/ideas";
import { securityMasterRepository } from "@/core/db/repositories/securities";
import { universeRepository } from "@/core/db/repositories/universe";
import { allUserIds } from "@/core/db/repositories/users";
import { followedSecurityIds } from "@/core/db/repositories/watchlists";
import { dateInTimeZone, type Decimal } from "@/core/finance";
import { dayToDate, epochDay, fetchSecIndustry, InMemoryRawResponseStore, parseFailsLine, parseSecFrame } from "@/core/marketdata";
import { openMispriced } from "@/core/research/mispriced-open";
import { LIVE_PRICE_DAYS } from "@/core/research/mispriced-search";
import { PriceBook } from "@/core/research/signal-backtest";

const dir = process.env.MISPRICED_SEARCH_DIR ?? "";
/** Anything but "yes" ranks and counts without writing. */
const write = process.env.MISPRICED_SEARCH_WRITE === "yes";
/** SEC's price files write tickers with letters and digits only. */
const symbolOf = (ticker: string) => ticker.toUpperCase().replace(/[^A-Z0-9]/g, "");

describe.runIf(dir)("search for smaller US companies", () => {
  it("opens the best of them as ideas", { timeout: 45 * 60_000 }, async () => {
    const userAgent = process.env.SEC_USER_AGENT;
    if (!userAgent) throw new Error("SEC_USER_AGENT is not set.");
    const on = dateInTimeZone(new Date(), "Australia/Sydney");
    const db = createDb();
    const universe = universeRepository(db);

    const companies = await universe.companies();
    const book = new PriceBook(new Set(companies.flatMap((c) => (c.ticker ? [symbolOf(c.ticker)] : []))));
    let lastDay = 0;
    for (const f of readdirSync(join(dir, "fails")).sort()) {
      for await (const line of createInterface({ input: createReadStream(join(dir, "fails", f), { encoding: "latin1" }), crlfDelay: Infinity })) {
        const row = parseFailsLine(line);
        if (!row) continue;
        lastDay = Math.max(lastDay, row.day);
        book.add(row);
      }
    }
    book.build();
    console.log(`Prices to ${lastDay ? dayToDate(lastDay) : "none"}.`);

    const floats = new Map<string, { end: string; value: Decimal }[]>();
    for (const f of readdirSync(join(dir, "float"))) {
      for (const r of parseSecFrame({ body: readFileSync(join(dir, "float", f), "utf8") }).rows) {
        if (!r.value.gt(0)) continue;
        const cik = r.cik.padStart(10, "0");
        floats.set(cik, [...(floats.get(cik) ?? []), { end: r.end, value: r.value }]);
      }
    }
    for (const list of floats.values()) list.sort((a, b) => a.end.localeCompare(b.end));

    const store = new InMemoryRawResponseStore();
    const result = await openMispriced(
      {
        universe,
        users: () => allUserIds(db),
        ideasFor: (userId) => {
          const ideas = ideasRepository(db, userId);
          return write ? ideas : { pipeline: () => ideas.pipeline(), recordSignal: async () => ({ recorded: false, openedIdea: false, wroteCard: false }) };
        },
        followed: (userId) => followedSecurityIds(db, userId),
        securities: write ? securityMasterRepository(db) : { findActive: securityMasterRepository(db).findActive, ensure: async () => ({ id: "not-saved" }) as never },
        // The book finds a ticker by a day it was in use; the oldest price that still counts is the safe one to ask for.
        seriesOf: (ticker) => book.find(symbolOf(ticker), epochDay(on) - LIVE_PRICE_DAYS - 1),
        floats,
        industryOf: async (cik) => {
          await new Promise((resolve) => setTimeout(resolve, 120)); // SEC limit: 10 requests a second.
          return (await fetchSecIndustry({ store, userAgent }, cik)).data?.sic ?? null;
        },
      },
      on,
    );
    console.log(`${write ? "Saved" : "Trial, nothing saved"}: ${JSON.stringify(result)}`);
    expect(result.opened).toBeLessThanOrEqual(result.recorded);
  });
});
