import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { universeRepository } from "@/core/db/repositories/universe";
import { openingWords } from "@/core/research/recent-filings";
import { createTestDatabase, createUser } from "./test-database";

// Made-up companies and filings only.
const ALICE = "00000000-0000-4000-8000-0000000f7601";
const NOW = new Date("2027-01-20T01:00:00Z");

type Row = [form: string, filed: string, items: string];
const submissions = (rows: readonly Row[]) => ({ cik: "11", filings: { recent: { accessionNumber: rows.map((_, i) => `0000000011-26-${String(i).padStart(6, "0")}`), form: rows.map((r) => r[0]), filingDate: rows.map((r) => r[1]), reportDate: rows.map(() => "2026-09-30"), primaryDocument: rows.map((_, i) => `d${i}.htm`), items: rows.map((r) => r[2]), primaryDocDescription: rows.map(() => "") } } });
const index = (...names: string[]) => `<html><body><table>${names.map((name, i) => `<tr><td>${i + 1}</td><td>Document</td><td><a href="/Archives/edgar/data/11/x/${name}">${name}</a></td><td>EX-99.${i + 1}</td><td>1000</td></tr>`).join("")}</table></body></html>`;

describe("list_recent_filings (D-176)", () => {
  let client: PGlite;
  let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
  let rows: Row[];
  let pages: Record<string, string>;
  const asked: string[] = [];
  const call = (input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === "list_recent_filings")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input) as Promise<{ ok: boolean; result: { companies: { filings: Record<string, unknown>[]; leftOut?: number; newestResults: string | null }[] } }>;

  beforeAll(async () => {
    ({ client, db } = await createTestDatabase());
    await createUser(client, ALICE, "alice-recent-filings@example.com");
    await universeRepository(db).saveCompanies([{ cik: "11", name: "Made Up Inc", ticker: "MKUP", exchange: "Nasdaq" }], new Date("2026-12-01T00:00:00Z"));
  }, 60_000);
  beforeEach(() => {
    asked.length = 0;
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 200 });
    vi.stubEnv("SEC_USER_AGENT", "Test test@example.com");
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      if (url.includes("/submissions/")) return new Response(JSON.stringify(submissions(rows)));
      const found = pages[url.slice(url.lastIndexOf("/") + 1)];
      return found ? new Response(found) : new Response("", { status: 404 });
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("lists reports and announcements with what is attached, and says when it could not look", async () => {
    rows = [
      ["8-K", "2026-12-10", "5.02,9.01"],
      ["4", "2026-12-01", ""],
      ["8-K", "2026-11-05", "2.02,9.01"],
      ["10-Q", "2026-11-04", ""],
      ["8-K", "2026-08-05", "2.02,9.01"],
    ];
    pages = {
      "0000000011-26-000002-index.htm": index("release.htm", "slides.htm"),
      "release.htm": "<html><body><p>EX-99.1 2 release.htm</p><p>EX-99.1</p><p>Exhibit 99.1</p><p>FOR IMMEDIATE RELEASE</p><p>Made Up Inc. Reports Third Quarter Results</p></body></html>",
    };
    const r = await call({ securities: ["NASDAQ:MKUP", "LSE:ZZQ"] });
    expect(r).toMatchObject({ ok: true, result: { companies: [{ newestResults: "2026-11-05" }, { problem: expect.stringContaining("Only US filers") }] } });
    // The August results are older than 120 days, and an insider's form 4 is not company news.
    expect(r.result.companies[0]!.filings).toEqual([
      { form: "8-K", filedOn: "2026-12-10", about: ["directors, executives or their pay"], url: expect.any(String), notOpened: true },
      {
        form: "8-K",
        filedOn: "2026-11-05",
        about: ["results"],
        url: expect.any(String),
        attachments: [
          { type: "EX-99.1", url: "https://www.sec.gov/Archives/edgar/data/11/x/release.htm", opensWith: "Made Up Inc. Reports Third Quarter Results" },
          { type: "EX-99.2", url: "https://www.sec.gov/Archives/edgar/data/11/x/slides.htm" },
        ],
      },
      { form: "10-Q", filedOn: "2026-11-04", periodEnd: "2026-09-30", url: expect.any(String) },
    ]);
    expect(asked.some((u) => u.endsWith("slides.htm"))).toBe(false);
  });

  it("never loses the results or a report among many notices", async () => {
    rows = [...Array.from({ length: 60 }, (): Row => ["8-K", "2026-12-20", "8.01"]), ["8-K", "2026-11-05", "2.02"], ["10-Q", "2026-11-04", ""]];
    pages = {};
    const { filings, leftOut, newestResults } = (await call({ securities: ["NASDAQ:MKUP"] })).result.companies[0]!;
    expect([filings.length, leftOut, newestResults]).toEqual([42, 20, "2026-11-05"]);
    expect(asked.filter((u) => u.endsWith("-index.htm"))).toHaveLength(12);
    expect(asked.some((u) => u.includes("000060-index"))).toBe(true);
  });

  it("gives the first words of a 6-K with its news inside, past the form on top", async () => {
    rows = [["6-K", "2026-12-03", ""]];
    pages = {
      "0000000011-26-000000-index.htm": index(),
      "d0.htm": `<html><body>${["6-K 1 d0.htm", "FORM 6-K", "Made Up Inc.", "Form 20-F ☒ Form 40-F ☐", "________", "Made Up Inc. to buy back 2 million shares"].map((l) => `<p>${l}</p>`).join("")}</body></html>`,
    };
    expect((await call({ securities: ["NASDAQ:MKUP"] })).result.companies[0]).toMatchObject({ newestResults: null, filings: [{ form: "6-K", opensWith: "Made Up Inc. to buy back 2 million shares" }] });
  });

  it("drops labels that share a line with the headline, and cuts long openings at a word", () => {
    expect(openingWords(["EX-99.1 2 release.htm EX-99.1 Made Up Inc. Raises Its Guide"])).toBe("Made Up Inc. Raises Its Guide");
    const words = openingWords(["Exhibit 99.1", "News Release", "word ".repeat(100)]);
    expect(words.endsWith("word …")).toBe(true);
    expect(words.length).toBeLessThan(264);
  });
});
