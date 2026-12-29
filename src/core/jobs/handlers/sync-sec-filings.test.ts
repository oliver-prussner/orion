import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { plainDate } from "@/core/finance";
import { Decimal } from "@/core/finance";
import { ProviderError, type Form4Summary, type SecFiling } from "@/core/marketdata";
import type { JobContext } from "../runner";
import { filingEvent, filingsToEvents, insiderTradeEvent, syncSecFilingsHandler } from "./sync-sec-filings";

// Made-up filings.
const f = (form: string, items: string[] = [], accessionNumber = `acc-${form}`): SecFiling => ({
  accessionNumber,
  form,
  filingDate: plainDate("2027-02-03"),
  reportDate: null,
  acceptedAt: new Date("2027-02-03T21:00:00Z"),
  items,
  description: null,
  url: "https://www.sec.gov/Archives/edgar/data/1/x/doc.htm",
});

describe("filingEvent", () => {
  it("maps forms to kind, category and materiality, and skips routine ones", () => {
    expect(filingEvent(f("10-K"))).toEqual({ kind: "filing", category: "results", materiality: "material", title: "10-K: annual report" });
    expect(filingEvent(f("10-Q/A"))).toEqual({ kind: "filing", category: "results", materiality: "notable", title: "10-Q/A: quarterly report (amended)" });
    expect(filingEvent(f("8-K", ["5.02", "2.02", "9.01"]))).toEqual({
      kind: "filing",
      category: "results",
      materiality: "material",
      title: "8-K: director or officer change; results of operations",
    });
    expect(filingEvent(f("8-K", ["9.01"]))).toMatchObject({ materiality: "info", title: "8-K: current report" });
    expect(filingEvent(f("4"))).toMatchObject({ kind: "insider_trade", category: "ownership" });
    expect(filingEvent(f("SC TO-T"))).toMatchObject({ category: "takeover", materiality: "material" });
    expect(filingEvent(f("8-K", ["4.01", "9.01"]))).toMatchObject({ category: "governance", materiality: "material", title: "8-K: change of auditor" });
    expect(filingEvent(f("NT 10-K"))).toEqual({ kind: "filing", category: "results", materiality: "material", title: "NT 10-K: late filing notice: the 10-K will be late" });
    expect(filingEvent(f("NT 10-Q/A"))).toMatchObject({ title: "NT 10-Q/A: late filing notice: the 10-Q will be late (amended)" });
    expect(filingEvent(f("SCHEDULE 13D/A"))).toMatchObject({ category: "ownership", materiality: "notable" });
    expect(filingEvent(f("424B2"))).toBeNull();
    expect(filingEvent(f("S-8"))).toBeNull();
  });

  it("turns filings into provider events for one security", () => {
    const events = filingsToEvents("sec-1", [f("10-K"), f("424B2")]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ externalId: "acc-10-K", occurredOn: "2027-02-03", securityIds: ["sec-1"], details: { form: "10-K" } });
  });
});

describe("first Schedule 13D", () => {
  const stake = { issuerCik: "12", issuerName: "Made-up Target", holder: "Sample Fund", percent: "8.9" };
  const events = (cik: string) => filingsToEvents("sec-1", [f("SCHEDULE 13D")], new Map(), { cik, read: new Map([["acc-SCHEDULE 13D", stake]]) });
  it("names the holder, and says when the stake is in another company", () => {
    expect(events("0000000012")[0]).toMatchObject({ materiality: "notable", title: "SCHEDULE 13D: Sample Fund holds 8.9% and may seek a say in the company", details: { stake: { ofThisCompany: true } } });
    expect(events("7")[0]).toMatchObject({ materiality: "info", title: "SCHEDULE 13D: Sample Fund holds 8.9% of Made-up Target", details: { stake: { ofThisCompany: false } } });
  });
});

describe("syncSecFilingsHandler", () => {
  const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
  const target = (ticker: string, symbol: string | null) => ({ securityId: `id-${ticker}`, ticker, exchangeCode: "NYSE", symbol, held: true, latestAnnualPeriodEnd: null, lastRetrievedAt: null });

  it("reads filings for securities with a CIK, records them and stops when rate limited", async () => {
    const recorded: ProviderEvent[][] = [];
    const asked: string[] = [];
    const handler = syncSecFilingsHandler({
      now: () => new Date("2027-02-10T00:00:00Z"),
      statements: { syncTargets: async () => [target("AAA", "1"), target("BBB", null), target("CCC", "3"), target("DDD", "4")] },
      fetchFilings: async (cik, since) => {
        asked.push(`${cik}@${since}`);
        if (cik === "3") throw new ProviderError("sec-edgar", "rate_limited", "slow down");
        return { data: [f("8-K", ["2.02"])], provider: "sec-edgar", retrievedAt: new Date(), licence: "public", rawResponseId: null } as never;
      },
      events: {
        record: async (_source, items) => {
          recorded.push([...items]);
          return items.length;
        },
      },
    });
    const out = (await handler(ctx)) as { securities: number; checked: number; rateLimited: boolean; results: Record<string, unknown> };
    expect(asked).toEqual(["1@2026-02-10", "3@2026-02-10"]);
    expect(out).toMatchObject({ securities: 3, checked: 2, rateLimited: true });
    expect(out.results["NYSE:AAA"]).toEqual({ status: "stored", filings: 1, added: 1 });
    expect(recorded[0]![0]!.securityIds).toEqual(["id-AAA"]);
  });
});

describe("companies Orion found, and filings that matter for a year (D-128)", () => {
  it("reads found companies after followed ones, and keeps an old late report but not an old quarterly report", async () => {
    const target = (ticker: string) => ({ securityId: `id-${ticker}`, ticker, exchangeCode: "NYSE", symbol: ticker, held: false, latestAnnualPeriodEnd: null, lastRetrievedAt: null });
    const recorded: ProviderEvent[] = [];
    const asked: string[] = [];
    const old = (form: string, accession: string, items: string[] = []) => ({ ...f(form, items, accession), filingDate: plainDate("2026-04-01") });
    await syncSecFilingsHandler({
      now: () => new Date("2027-02-10T00:00:00Z"),
      statements: { syncTargets: async (_p, _e, o) => (o?.includeIdeas ? [target("IDEA"), target("MINE")] : [target("MINE")]) },
      fetchFilings: async (cik) => (asked.push(cik), { data: [old("NT 10-K", `${cik}-late`), old("8-K", `${cik}-auditor`, ["4.01"]), old("10-Q", `${cik}-quarter`)] }) as never,
      events: { record: async (_s, items) => (recorded.push(...items), items.length) },
    })({ job: {}, step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext);
    expect(asked).toEqual(["MINE", "IDEA"]);
    expect(recorded.map((e) => e.externalId)).toEqual(["MINE-late", "MINE-auditor", "IDEA-late", "IDEA-auditor"]);
  });
});

describe("insider trades from Form 4", () => {
  const ctx = { job: {} as JobContext["job"], step: <T,>(_k: string, fn: () => Promise<T>) => fn() } as JobContext;
  const target = { securityId: "id-AAA", ticker: "AAA", exchangeCode: "NYSE", symbol: "1", held: true, latestAnnualPeriodEnd: null, lastRetrievedAt: null };
  const summary = (over: Partial<Form4Summary> = {}): Form4Summary => ({
    owner: "Doe Jane",
    roles: ["director"],
    officerTitle: null,
    bought: { shares: new Decimal(0), value: new Decimal(0) },
    sold: { shares: new Decimal(0), value: new Decimal(0) },
    otherTransactions: 0,
    underPlan: false,
    ...over,
  });

  it("says what was bought or sold and how much it matters", () => {
    const buy = insiderTradeEvent(f("4"), summary({ bought: { shares: new Decimal("12500"), value: new Decimal("250000.50") } }));
    expect(buy).toMatchObject({ materiality: "notable", title: "4: Doe Jane (director) bought 12,500 shares for about US$250,001" });
    expect(buy.details).toMatchObject({ insider: { boughtShares: "12500", boughtValue: "250000.50", currency: "USD" } });
    const bigSale = insiderTradeEvent(f("4"), summary({ officerTitle: "CEO", sold: { shares: new Decimal("50000"), value: new Decimal("1000000") } }));
    expect(bigSale).toMatchObject({ materiality: "notable", title: "4: Doe Jane (CEO) sold 50,000 shares for about US$1,000,000" });
    const planned = insiderTradeEvent(f("4"), summary({ underPlan: true, sold: { shares: new Decimal("50000"), value: new Decimal("2000000") } }));
    expect(planned).toMatchObject({ materiality: "info" });
    expect(planned.title).toContain("under a 10b5-1 plan");
    expect(insiderTradeEvent(f("4"), summary({ otherTransactions: 2 }))).toMatchObject({ materiality: "info", title: "4: Doe Jane (director) grant, option exercise or tax withholding only" });
  });

  it("reads Form 4s within a budget and holds back the ones it couldn't read", async () => {
    const recorded: ProviderEvent[] = [];
    const read: string[] = [];
    const handler = syncSecFilingsHandler({
      now: () => new Date("2027-02-10T00:00:00Z"),
      statements: { syncTargets: async () => [target] },
      fetchFilings: async () => ({ data: [f("4", [], "a1"), f("4", [], "a2"), f("4", [], "a3"), f("4", [], "a4"), f("10-Q")] }) as never,
      fetchForm4: async (accession) => {
        read.push(accession);
        if (accession === "a2") throw new ProviderError("sec-edgar", "invalid_response", "not a Form 4");
        if (accession === "a3") throw new ProviderError("sec-edgar", "unavailable", "down");
        return { data: summary({ bought: { shares: new Decimal("10"), value: new Decimal("100") } }), fromCache: accession === "a1" };
      },
      form4CallsPerRun: 2,
      events: {
        record: async (_s, items) => {
          recorded.push(...items);
          return items.length;
        },
      },
    });
    const out = (await handler(ctx)) as { results: Record<string, unknown> };
    // a1 came from the store (free), a2 used a call and failed to parse, a3 failed in transit, a4 is over budget.
    expect(read).toEqual(["a1", "a2", "a3"]);
    expect(recorded.map((e) => [e.externalId, e.materiality])).toEqual([
      ["a1", "notable"],
      ["a2", "notable"],
      ["acc-10-Q", "notable"],
    ]);
    expect(recorded[0]!.title).toContain("bought 10 shares");
    expect(recorded[1]!.title).toBe("4: insider trade by a director, officer or 10% holder");
    expect(out.results["NYSE:AAA"]).toEqual({ status: "stored", filings: 5, added: 3, form4sWaiting: 2 });
  });
});
