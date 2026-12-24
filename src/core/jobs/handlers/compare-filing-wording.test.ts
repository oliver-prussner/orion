import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { plainDate } from "@/core/finance";
import { ProviderError, type SecFiling } from "@/core/marketdata";
import { MIN_WORDS } from "@/core/research/filing-wording";
import type { JobContext } from "../runner";
import { compareFilingWordingHandler, WORDING_SOURCE, WordingDetails } from "./compare-filing-wording";

// Made-up filings: each document is one word repeated, so it either matches fully or not at all.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
const filing = (accessionNumber: string, filingDate: string, reportDate: string, form = "10-K"): SecFiling => ({
  accessionNumber,
  form,
  filingDate: plainDate(filingDate),
  reportDate: plainDate(reportDate),
  acceptedAt: null,
  items: [],
  description: null,
  url: `https://www.sec.gov/Archives/edgar/data/1/${accessionNumber}/doc.htm`,
});
const target = (ticker: string, symbol: string | null) => ({ securityId: `id-${ticker}`, ticker, exchangeCode: "NYSE", symbol, held: true, latestAnnualPeriodEnd: null, lastRetrievedAt: null });
const words = (word: string) => `<p>${`${word} `.repeat(MIN_WORDS)}</p>`;
const listed: Record<string, SecFiling[]> = {
  "1": [filing("new", "2027-02-03", "2026-12-31"), filing("old", "2026-02-04", "2025-12-31"), filing("lone", "2027-02-01", "2026-12-31", "10-Q")],
  "2": [filing("same", "2027-02-05", "2026-12-31"), filing("before", "2026-02-05", "2025-12-31")],
};
const text: Record<string, string> = { new: words("alpha"), old: words("beta"), same: `${words("alpha")}<p>substantial doubt about our ability to continue as a going concern</p>`, before: words("alpha") };

function setup(options: { perRun?: number; document?: (url: string) => Promise<string> } = {}) {
  const stored: ProviderEvent[] = [];
  const read: string[] = [];
  const handler = compareFilingWordingHandler({
    now: () => new Date("2027-02-10T00:00:00Z"),
    comparisonsPerRun: options.perRun,
    statements: { syncTargets: async () => [target("AAA", "1"), target("NOCIK", null), target("BBB", "2")] },
    fetchFilings: async (cik) => ({ data: listed[cik]! }) as never,
    fetchDocument:
      options.document ??
      (async (url) => {
        const id = url.split("/").at(-2)!;
        read.push(id);
        return text[id]!;
      }),
    events: {
      known: async (source, ids) => {
        expect(source).toBe(WORDING_SOURCE);
        return new Set(ids.filter((id) => stored.some((e) => e.externalId === id)));
      },
      record: async (_source, events) => {
        stored.push(...events);
        return events.length as never;
      },
    },
  });
  return { handler, stored, read };
}

describe("compareFilingWordingHandler", () => {
  it("compares each new report with the one a year earlier, once", async () => {
    const { handler, stored, read } = setup();
    // The 10-Q has no earlier one to compare with, so it is left alone.
    expect(await handler(ctx)).toMatchObject({ compared: 2, results: { "AAA 10-K": { changedALot: true }, "BBB 10-K": { changedALot: false, toneShift: true } } });
    expect(read).toEqual(["new", "old", "same", "before"]);
    // BBB's wording hardly changed, but it newly says "going concern": material, with the tone kept.
    expect(stored.map((e) => [e.externalId, e.materiality, e.securityIds])).toEqual([["new", "notable", ["id-AAA"]], ["same", "material", ["id-BBB"]]]);
    expect(WordingDetails.parse(stored[1]!.details).tone).toMatchObject({ rose: false, newSevere: ["going concern"] });
    expect(stored[1]!.title).toContain('new this year: "going concern"');
    expect(WordingDetails.parse(stored[0]!.details)).toMatchObject({ form: "10-K", changedALot: true, jaccard: "0.0000", comparedWithFiledOn: "2026-02-04" });
    expect(await handler(ctx)).toMatchObject({ compared: 0, results: {} });
  });

  it("stops at its limit and picks up the rest the next day", async () => {
    const { handler, stored } = setup({ perRun: 1 });
    await handler(ctx);
    await handler(ctx);
    expect(stored.map((e) => e.externalId)).toEqual(["new", "same"]);
  });

  it("reports a document it could not read and stores nothing, so it is tried again", async () => {
    const { handler, stored } = setup({ document: async () => Promise.reject(new ProviderError("sec-edgar", "unavailable", "down")) });
    expect(await handler(ctx)).toMatchObject({ results: { "AAA 10-K": { status: "failed", reason: "unavailable" } } });
    expect(stored).toEqual([]);
  });
});
