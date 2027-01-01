import type { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ORION_TOOLS, runTool } from "@/core/ai/tools";
import { universeRepository } from "@/core/db/repositories/universe";
import { filingExhibits, guidanceLines } from "@/core/research/guidance";
import { createTestDatabase, createUser } from "./test-database";

// A made-up company, releases and slides only.
const ALICE = "00000000-0000-4000-8000-0000000f7301";
const NOW = new Date("2027-01-20T01:00:00Z");

const index = (rows: readonly [name: string, type: string][]) =>
  `<html><body><table>${rows.map(([name, type], i) => `<tr><td>${i + 1}</td><td>Document</td><td><a href="/Archives/edgar/data/11/x/${name}">${name}</a></td><td>${type}</td><td>1000</td></tr>`).join("")}</table></body></html>`;
const page = (...parts: string[]) => `<html><body>${parts.join("")}<p>${"Made Up Inc. makes things that do not exist for people who do not either. ".repeat(6)}</p></body></html>`;
const p = (text: string) => `<p>${text}</p>`;
const table = (...rows: string[][]) => `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;

describe("guidance lines (D-173)", () => {
  it("finds the press release and slides of a filing, not the filing itself", () => {
    expect(filingExhibits(index([["main.htm", "8-K"], ["pr.htm", "EX-99.1"], ["slides.htm", "EX-99.2"], ["logo.jpg", "GRAPHIC"]]), "https://www.sec.gov/Archives/edgar/data/11/x/x-index.htm")).toEqual([
      { type: "EX-99.1", url: "https://www.sec.gov/Archives/edgar/data/11/x/pr.htm" },
      { type: "EX-99.2", url: "https://www.sec.gov/Archives/edgar/data/11/x/slides.htm" },
    ]);
  });

  it("takes the guide's section and stops at the next one", () => {
    const found = guidanceLines(
      ["Made Up Reports Third Quarter and Raises Guidance", "Sales were $90 million, up 4%.", "2026 Outlook", "Sales | $400 to $410 million", "6", "Interest | about $20 million", "Conference Call", "Dial 555 0100 before 9 am with code 1234."],
      2026,
    );
    expect(found.guide).toEqual(["2026 Outlook", "Sales | $400 to $410 million", "Interest | about $20 million"]);
    expect(found.guideYear).toBe(2026);
  });

  it("stops at a title in capitals once the guide has its figures, and says no line twice", () => {
    const said = "We expect full-year 2026 sales of $400 million.";
    expect(guidanceLines(["2026 FINANCIAL GUIDANCE", "THE YEAR AHEAD", said, "CAPITAL ALLOCATION", "We paid $7 million of dividends."], 2026).guide).toEqual(["2026 FINANCIAL GUIDANCE", "THE YEAR AHEAD", said]);
  });

  it("ends a guide table at its last row", () => {
    const found = guidanceLines(["Measure | Prior guidance | Current guidance", "Adj. EBITDA | $50 million | $55 million", "About the numbers", "Made Up was founded in a shed.", "Shed | 1 | 2"], 2026);
    expect(found.guide).toEqual(["Measure | Prior guidance | Current guidance", "Adj. EBITDA | $50 million | $55 million"]);
  });

  it("takes the company's own way from profit to cash, and costs it names once", () => {
    const found = guidanceLines(
      ["Adjusted EBITDA | $55", "Interest paid | (20)", "Free cash flow | $25", "Restructuring costs | 4 | 6", "Restructuring costs | 4 | 6", "Selling costs excluding impairment | 30 | 31", "We expect to record restructuring charges of $5 million in the fourth quarter of 2026."],
      2026,
    );
    expect(found.profitToCash).toEqual(["Adjusted EBITDA | $55", "Interest paid | (20)", "Free cash flow | $25"]);
    expect(found.oneOffCosts).toEqual(["Restructuring costs | 4 | 6", "We expect to record restructuring charges of $5 million in the fourth quarter of 2026."]);
  });

  it("reads a forecast of free cash flow set out line by line, and not the guesses behind staff options", () => {
    const rows = ["Forecasted Net Cash Provided by Operating Activities | $ | 815", "Forecasted Capital Expenditures | (215)", "Forecasted Free Cash Flow | $ | 600"];
    const found = guidanceLines(["Reconciliation of Forecasted Net Cash Provided by Operating Activities to Forecasted Free Cash Flow | 2026", ...rows, "About the numbers", "Expected volatility | 45%"], 2026);
    expect(found.guide).toEqual(rows);
    expect(found.profitToCash).toEqual(rows);
  });

  it("takes the year from what the company will earn, not from its other plans", () => {
    const plans = ["We expect to open a second shed in early 2027.", "The US launch of the made-up pill is expected in 2027.", "We expect approval in 2027."];
    expect(guidanceLines([...plans, "We expect 2026 sales of $400 million."], 2026).guideYear).toBe(2026);
  });

  it("ends the guide at the highlights, and leaves lists of risks out", () => {
    const found = guidanceLines(["Guidance", "Sales are expected to rise by 5%.", "Results highlights", "Sheds | 12 | 14", "(x) | our ability to forecast demand and manage 3 sheds;"], 2026);
    expect(found.guide).toEqual(["Guidance", "Sales are expected to rise by 5%."]);
  });

  it("takes no guide from results held against an old one, and keeps a raised one", () => {
    const raised = "We are raising our full-year 2026 revenue guidance to $600 million, above our prior guidance of $580 million.";
    expect(
      guidanceLines(
        ["Made Up Posts Strong Trajectory and Q3 Results at the Top End of Guidance", "In combination with a healthy shed, Made Up generated strong financial results for the third quarter. Revenue was $182.8 million, representing 20% growth year-over-year and landing at the top of its previously issued $181-183 million guidance range. Adjusted EBITDA was $43.2 million, representing a 24% margin and exceeding the high end of its previously issued $41-43 million guidance range. These results reflect the ability of Made Up to grow in an industry that continues to evolve.", "Third quarter 2026 revenue was $182.8 million, landing at the top of its previously issued $181-183 million guidance range.", "Adjusted EBITDA was $43.2 million, exceeding the high end of its guidance for the quarter of $41-43 million.", raised],
        2026,
      ).guide,
    ).toEqual([raised]);
  });

  it("quotes a long guide to its end, and a bullet once", () => {
    const long = `We expect full-year 2026 revenue of $4.45 to $4.60 billion, ${"with steady demand in every region and in both of our sheds, ".repeat(6)}and EPS of $4.00 to $4.35.`;
    const bullet = `• Adjusted EBITDA for 2026 is expected to be $200 million, ${"helped by sheds of every size, ".repeat(4)}or a margin of 24%.`;
    const found = guidanceLines([long, bullet, bullet.replace("• ", "")], 2026);
    expect(found.guide).toHaveLength(2);
    expect(found.guide[0]).toContain("$4.35");
  });

  it("keeps the rest of a guide that names neither the year nor the word again", () => {
    const [sales, profit] = ["We now expect full-year 2026 revenue of $4.70 to $4.85 billion.", "Adjusted EBITDA of $500 to $535 million and EPS of $4.00 to $4.35."];
    expect(guidanceLines([`${sales} ${profit} Sales were $90 million to $95 million in two quarters that are over. We like sheds.`.replace("Sales were", "We opened 2 sheds. Sales were")], 2026).guide).toEqual([sales, profit]);
  });

  it("mends a forecast broken over two lines", () => {
    expect(guidanceLines(["We like sheds very much. For the third quarter of 2026, the Company expects", "revenue of $105 to $115 million."], 2026).guide).toEqual(["For the third quarter of 2026, the Company expects revenue of $105 to $115 million."]);
  });

  it("puts a cash table's own period over it", () => {
    const period = "Three months ended March 31, 2026";
    expect(guidanceLines([period, "(in millions)", "Adjusted EBITDA | $55", "Free cash flow | $25"], 2026).profitToCash).toEqual([period, "Adjusted EBITDA | $55", "Free cash flow | $25"]);
  });

  it("tells next year from this one, and leaves legal words out", () => {
    const found = guidanceLines(
      ["For fiscal 2026 we expect sales of $400 million.", "In 2027 we expect interest to fall by about $5 million.", "Forward-looking statements such as our 2026 guidance of $400 million may prove wrong."],
      2026,
    );
    expect(found.guide).toEqual(["For fiscal 2026 we expect sales of $400 million."]);
    expect(found.nextYear).toEqual(["In 2027 we expect interest to fall by about $5 million."]);
  });
});

describe("get_company_guidance", () => {
  let client: PGlite;
  let db: Awaited<ReturnType<typeof createTestDatabase>>["db"];
  const call = (input: unknown) => runTool(ORION_TOOLS.find((t) => t.name === "get_company_guidance")!, { db, userId: ALICE, origin: "https://orion.example", now: NOW }, input);
  let filings: [form: string, filed: string, items: string][] = [
    ["8-K", "2026-12-10", "7.01,9.01"],
    ["8-K", "2026-11-05", "2.02,9.01"],
    ["10-Q", "2026-11-04", ""],
    ["8-K", "2026-08-05", "2.02,9.01"],
  ];
  const listOf = () => ({ cik: "11", filings: { recent: { accessionNumber: filings.map((_, i) => `0000000011-26-00000${i}`), form: filings.map((f) => f[0]), filingDate: filings.map((f) => f[1]), reportDate: filings.map((f) => f[1]), primaryDocument: filings.map((_, i) => `d${i}.htm`), items: filings.map((f) => f[2]), primaryDocDescription: filings.map(() => "") } } });
  const pages: Record<string, string> = {
    "0000000011-26-000000-index.htm": index([["early.htm", "EX-99.1"]]),
    "0000000011-26-000001-index.htm": index([["q3.htm", "EX-99.1"], ["pictures.htm", "EX-99.2"]]),
    "0000000011-26-000003-index.htm": index([["q2.htm", "EX-99.1"]]),
    "early.htm": page(p("Initial 2027 Outlook"), table(["Sales", "$420 to $430 million"]), p("We expect 2027 sales of $425 million at the middle."), p("Our 2027 guidance assumes no price rise, or $3 million.")),
    "q3.htm": page(p("2026 Outlook"), table(["Sales", "$400 to $410 million"])),
    "pictures.htm": "<html><body><img src='a.jpg'></body></html>",
    "q2.htm": page(p("2026 Outlook"), table(["Sales", "$390 to $400 million"])),
  };

  beforeAll(async () => {
    ({ client, db } = await createTestDatabase());
    await createUser(client, ALICE, "alice-guidance@example.com");
    await universeRepository(db).saveCompanies([{ cik: "11", name: "Made Up Inc", ticker: "MKUP", exchange: "Nasdaq" }], new Date("2026-12-01T00:00:00Z"));
  }, 60_000);
  beforeEach(() => {
    vi.stubEnv("SEC_USER_AGENT", "Test test@example.com");
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/submissions/")) return new Response(JSON.stringify(listOf()));
      const found = pages[url.slice(url.lastIndexOf("/") + 1)];
      return found ? new Response(found) : new Response("", { status: 404 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("sets the newest guide beside the one before, with what came since and what is missing", async () => {
    const r = (await call({ securities: ["NASDAQ:MKUP", "LSE:ZZQ"] })) as { result: { companies: Record<string, unknown>[] } };
    expect(r).toMatchObject({
      ok: true,
      result: {
        companies: [
          {
            security: "NASDAQ:MKUP",
            newest: {
              filedOn: "2026-11-05",
              documents: [
                { type: "EX-99.1", url: expect.stringMatching(/^https:\/\/www\.sec\.gov\/.*q3\.htm$/), guideYear: 2026, guide: ["2026 Outlook", "Sales | $400 to $410 million"] },
                { type: "EX-99.2", unreadable: true },
              ],
            },
            before: { filedOn: "2026-08-05", documents: [{ guide: ["2026 Outlook", "Sales | $390 to $400 million"] }] },
            since: [{ filedOn: "2026-12-10", documents: [{ guideYear: 2027 }] }],
          },
          { security: "LSE:ZZQ", problem: expect.stringContaining("Only US filers") },
        ],
      },
    });
    // The early guide for 2027 is a word on next year.
    expect(r.result.companies[0]!.notFound).toEqual(["a table from profit or operating cash to free cash flow", "one-off costs"]);
  });

  it("counts a section on next year as a word on it", async () => {
    const was = pages["q3.htm"]!;
    const kept = filings;
    filings = [["8-K", "2026-11-05", "2.02,9.01"], ["8-K", "2026-08-05", "2.02,9.01"]];
    pages["0000000011-26-000000-index.htm"] = index([["q3.htm", "EX-99.1"]]);
    pages["q3.htm"] = page(p("2026 Outlook"), table(["Sales", "$400 to $410 million"]), p("Full Year 2027 Considerations"), table(["Sales", "2% currency headwind"]));
    const r = (await call({ securities: ["NASDAQ:MKUP"] })) as { result: { companies: { since: unknown[]; notFound: string[] }[] } };
    Object.assign(pages, { "q3.htm": was, "0000000011-26-000000-index.htm": index([["early.htm", "EX-99.1"]]) });
    filings = kept;
    expect(r.result.companies[0]!.notFound).not.toContain("a word on next year");
  });

  it("looks further back when the results before hold no guide", async () => {
    const kept = filings;
    filings = [["8-K", "2026-11-05", "2.02,9.01"], ["8-K", "2026-10-20", "2.02,9.01"], ["10-Q", "2026-08-05", ""], ["8-K", "2026-08-05", "2.02,9.01"]];
    const was = { ...pages };
    Object.assign(pages, { "0000000011-26-000000-index.htm": index([["q3.htm", "EX-99.1"]]), "0000000011-26-000001-index.htm": index([["look.htm", "EX-99.1"]]), "look.htm": page(p("Third quarter 2026 sales were $99 million, at the top of our previously issued guidance range.")) });
    const r = await call({ securities: ["NASDAQ:MKUP"] });
    expect(r).toMatchObject({ result: { companies: [{ newest: { filedOn: "2026-11-05" }, before: { filedOn: "2026-08-05", documents: [{ guide: ["2026 Outlook", "Sales | $390 to $400 million"] }] } }] } });
    filings = kept;
    Object.assign(pages, was);
  });

  it("finds a foreign company's results among its other notices by their first words", async () => {
    filings = [
      ["6-K", "2026-12-20", ""],
      ["6-K", "2026-11-05", ""],
      ["6-K", "2026-11-05", ""],
      ["6-K", "2026-10-20", ""],
      ["6-K", "2026-08-05", ""],
    ];
    const form = p("Form 20-F ☒ Form 40-F ☐");
    Object.assign(pages, {
      "0000000011-26-000000-index.htm": index([]),
      "0000000011-26-000001-index.htm": index([["q3.htm", "EX-99.1"]]),
      "0000000011-26-000002-index.htm": index([["update.htm", "EX-99.1"]]),
      "0000000011-26-000003-index.htm": index([]),
      "0000000011-26-000004-index.htm": index([]),
      "d0.htm": page(form, p("Made Up N.V. – share repurchase programme, third quarter")),
      "q3.htm": page(p("Interim condensed consolidated financial statements"), p("Sales by segment")),
      "update.htm": page(p("Q3 2026 Update"), p("2026 Outlook"), table(["Sales", "€400 to €410 million"])),
      "d3.htm": page(form, p("Made Up N.V. to announce third quarter results on 5 November")),
      "d4.htm": page(form, p("Made Up N.V. reports second quarter results"), p("2026 Outlook"), table(["Sales", "€390 to €400 million"])),
    });
    const r = await call({ securities: ["NASDAQ:MKUP"] });
    expect(r).toMatchObject({
      result: {
        companies: [
          {
            newest: { filedOn: "2026-11-05", documents: [{ type: "EX-99.1" }, { guide: ["2026 Outlook", "Sales | €400 to €410 million"] }] },
            before: { filedOn: "2026-08-05", documents: [{ type: "6-K", guide: ["2026 Outlook", "Sales | €390 to €400 million"] }] },
            since: [],
          },
        ],
      },
    });
  });
});
