import { describe, expect, it, vi } from "vitest";
import { filedSituations, party } from "./special-situations";

// Made-up companies, in the layout SEC's search gave on 30 December 2026.
interface Hit { n: number; names?: string[]; form?: string; type?: string; items?: string[]; on?: string; sics?: string[]; cik?: string }
const hit = ({ n, names = ["EXAMPLE CO  (EXC, EXCW)  (CIK 0000012345)"], form = "8-K", type = form, items = [], on = "2026-12-01", sics = ["3714"], cik = "0000012345" }: Hit) => {
  const adsh = `0001234567-26-${String(n).padStart(6, "0")}`;
  return { _id: `${adsh}:doc.htm`, _source: { ciks: [cik, "0000000099"], display_names: names, form, file_type: type, file_date: on, adsh, items, sics } };
};
const answer = (hits: unknown[], total = hits.length) => new Response(JSON.stringify({ hits: { total: { value: total }, hits } }));
const wait = async () => {};
const run = (kind: Parameters<typeof filedSituations>[0], fetchImpl: (url: string) => Promise<Response>) => filedSituations(kind, "2026-11-15", "2026-12-29", { fetchImpl, wait });

describe("party", () => {
  it("takes SEC's company line apart", () => {
    expect(party("EXAMPLE CO  (EXC, EXC-PA)  (CIK 0000012345)")).toEqual({ name: "EXAMPLE CO", tickers: ["EXC", "EXC-PA"] });
    expect(party("Example Holding, Inc.  (CIK 0000012345)")).toEqual({ name: "Example Holding, Inc.", tickers: [] });
    expect(party("Example (Bermuda) Ltd  (CIK 0000012345)")).toEqual({ name: "Example (Bermuda) Ltd", tickers: [] });
    expect(party("Example (Bermuda)  (CIK 0000012345)")).toEqual({ name: "Example (Bermuda)", tickers: [] });
  });
});

describe("filedSituations", () => {
  it("lists first notices of a stake, one row a company, with who filed", async () => {
    const holder = "Made-up Capital  (CIK 0000000099)";
    const stake = { form: "SCHEDULE 13D", names: ["EXAMPLE CO  (EXC)  (CIK 0000012345)", holder] };
    const { companies } = await run("activist_stake", async () =>
      answer([
        hit({ ...stake, n: 1 }),
        hit({ ...stake, n: 2, on: "2026-12-20" }),
        hit({ ...stake, n: 3, form: "SCHEDULE 13D/A", on: "2026-12-28" }),
        hit({ ...stake, n: 4, cik: "7", names: ["Private Co  (CIK 0000000007)", holder] }),
        hit({ ...stake, n: 5, cik: "8", names: ["Some Fund  (FND)  (CIK 0000000008)", holder], sics: [] }),
        hit({ ...stake, n: 6, cik: "9", names: ["Shell Co  (SHL)  (CIK 0000000009)", holder], sics: ["6770", "0000"] }),
      ]),
    );
    expect(companies).toEqual([{ cik: "12345", name: "EXAMPLE CO", tickers: ["EXC"], filed: "2026-12-20", form: "SCHEDULE 13D", items: [], by: ["Made-up Capital"], filings: 2, url: "https://www.sec.gov/Archives/edgar/data/12345/000123456726000002/doc.htm" }]);
  });

  it("keeps sold units and passes over companies that were taken over", async () => {
    const { companies } = await run("unit_sold", async () => answer([hit({ n: 1, items: ["2.01", "9.01"] }), hit({ n: 2, items: ["2.01", "5.01"], cik: "7" }), hit({ n: 3, items: ["8.01"], cik: "8" })]));
    expect(companies.map((c) => [c.cik, c.filings])).toEqual([["12345", 1]]);
  });

  it("leaves a person's trust out of new listings, and keeps property companies and business trusts", async () => {
    const names = ["Made Up Person Life Estate & Trust", "The Made Up Family Trust", "Made Up Real Estate & Trust Co", "Made Up Hotel Properties Trust"];
    const { companies } = await run("spin_off_registered", async () => answer(names.map((name, i) => hit({ n: i + 1, form: "10-12B", cik: String(i + 1), names: [`${name}  (CIK 000000000${i + 1})`] }))));
    expect(companies.map((c) => c.cik).toSorted()).toEqual(["3", "4"]);
  });

  it("ignores words found only in an attached contract", async () => {
    const { companies } = await run("spin_off_planned", async () => answer([hit({ n: 1, type: "EX-10.1" }), hit({ n: 2, type: "EX-99.1", cik: "7" })]));
    expect(companies.map((c) => c.cik)).toEqual(["7"]);
  });

  it("reads every page, asks again after server errors, and says when it stopped early", async () => {
    const pages = vi.fn(async (url: string) => answer([hit({ n: Number(new URL(url).searchParams.get("from") ?? 0) + 1, form: "10-12B" })], 150));
    pages.mockImplementationOnce(async () => new Response("", { status: 500 }));
    pages.mockImplementationOnce(async () => new Response("", { status: 500 }));
    expect(await run("spin_off_registered", pages)).toMatchObject({ cutShort: false, companies: [{ filings: 2 }] });
    expect(pages).toHaveBeenCalledTimes(4);
    expect(new URL(pages.mock.calls[0]![0]).searchParams.has("q")).toBe(false);
    expect((await run("spin_off_registered", async () => answer([hit({ n: 1, form: "10-12B" })], 5000))).cutShort).toBe(true);
    await expect(run("spin_off_registered", async () => new Response("", { status: 500 }))).rejects.toThrow("HTTP 500");
  });
});
