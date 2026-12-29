import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { ReportReadError } from "@/core/sources/polite-fetch";
import type { JobContext } from "../runner";
import { findFilingMentionsHandler, MENTION_READS_PER_RUN, MENTIONS_SOURCE, MOST_FILERS } from "./find-filing-mentions";

// Made-up companies and filings.
const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
const target = (n: number) => ({ id: `id-${n}`, name: `Quokka${n} Mining Ltd`, ticker: `QK${n}`, exchangeCode: "ASX" });
const hit = (company: string, acc: string, type = "8-K") => ({ company, form: "8-K", type, document: null, filed: "2027-02-08", url: `https://www.sec.gov/Archives/edgar/data/1/${acc}/a.htm` });
type Hit = ReturnType<typeof hit>;

function setup(o: { targets?: ReturnType<typeof target>[]; hits?: (words: string) => Hit[]; total?: number; lines?: (url: string) => Promise<string[]> }) {
  const stored: ProviderEvent[] = [];
  const read: string[] = [];
  let searches = 0;
  const handler = findFilingMentionsHandler({
    now: () => new Date("2027-02-10T00:00:00Z"),
    wait: async () => {},
    targets: async () => o.targets ?? [target(1)],
    search: async (q) => {
      searches++;
      expect(q).toMatchObject({ from: "2027-02-03", to: "2027-02-10" });
      const results = o.hits!(q.words);
      return { total: o.total ?? results.length, results };
    },
    lines: async (url) => {
      read.push(url);
      return o.lines ? o.lines(url) : ["Our supplier Quokka1 Mining will close its plant."];
    },
    events: {
      known: async (_s, ids) => new Set(ids.filter((id) => stored.some((e) => e.externalId === id))),
      record: async (source, events) => {
        expect(source).toBe(MENTIONS_SOURCE);
        stored.push(...events);
        return events.length;
      },
    },
  });
  return { handler, stored, read, searches: () => searches };
}

describe("findFilingMentionsHandler", () => {
  it("stores who named the company and their words, once", async () => {
    const { handler, stored, read } = setup({
      hits: () => [hit("BUYER CO (BUY) (CIK 0000000009)", "acc1"), hit("BUYER CO (BUY) (CIK 0000000009)", "acc2"), hit("QUOKKA1 MINING LTD (CIK 0000000008)", "own"), hit("LENDER INC (CIK 0000000007)", "acc3", "EX-4.1")],
    });
    expect(await handler(ctx)).toMatchObject({ companies: 1, added: 1, failed: 0 });
    expect(stored[0]).toMatchObject({
      externalId: "id-1:acc1",
      occurredOn: "2027-02-08",
      materiality: "info",
      title: 'Buyer Co names Quokka1 Mining in a US filing: "Our supplier Quokka1 Mining will close its plant."',
      securityIds: ["id-1"],
    });
    expect(read).toHaveLength(1);
    expect(await handler(ctx)).toMatchObject({ added: 0 });
    expect(read).toHaveLength(1);
  });

  it("passes over a company everyone names", async () => {
    const many = Array.from({ length: MOST_FILERS + 1 }, (_, i) => hit(`FILER ${i} (CIK ${i})`, `a${i}`));
    const { handler, read } = setup({ hits: () => many });
    expect(await handler(ctx)).toMatchObject({ namedEverywhere: 1, added: 0 });
    expect(read).toHaveLength(0);
    expect(await setup({ hits: () => [], total: 101 }).handler(ctx)).toMatchObject({ namedEverywhere: 1 });
  });

  it("leaves the rest for the next day at its limit, and when a page can't be read", async () => {
    const targets = Array.from({ length: 5 }, (_, i) => target(i));
    const { handler, read } = setup({ targets, hits: (w) => Array.from({ length: 8 }, (_, i) => hit(`FILER ${i} (CIK ${i})`, `${w.slice(1, 8)}-${i}`)), lines: async () => [] });
    expect(await handler(ctx)).toMatchObject({ waiting: 40 - MENTION_READS_PER_RUN });
    expect(read).toHaveLength(MENTION_READS_PER_RUN);
    const broken = setup({ hits: () => [hit("BUYER CO (CIK 9)", "acc1")], lines: async () => { throw new ReportReadError("no"); } });
    expect(await broken.handler(ctx)).toMatchObject({ waiting: 1, added: 0 });
  });

  it("stops asking after three failures in a row and counts the rest as failed", async () => {
    const s = setup({ targets: Array.from({ length: 6 }, (_, i) => target(i)), hits: () => { throw new ReportReadError("down"); } });
    expect(await s.handler(ctx)).toMatchObject({ failed: 6 });
    expect(s.searches()).toBe(3);
  });
});
