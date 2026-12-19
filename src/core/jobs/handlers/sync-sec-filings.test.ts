import { describe, expect, it } from "vitest";
import type { ProviderEvent } from "@/core/db/repositories/events";
import { plainDate } from "@/core/finance";
import { ProviderError, type SecFiling } from "@/core/marketdata";
import type { JobContext } from "../runner";
import { filingEvent, filingsToEvents, syncSecFilingsHandler } from "./sync-sec-filings";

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
    expect(filingEvent(f("424B2"))).toBeNull();
    expect(filingEvent(f("S-8"))).toBeNull();
  });

  it("turns filings into provider events for one security", () => {
    const events = filingsToEvents("sec-1", [f("10-K"), f("424B2")]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ externalId: "acc-10-K", occurredOn: "2027-02-03", securityIds: ["sec-1"], details: { form: "10-K" } });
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
    expect(asked).toEqual(["1@2027-01-11", "3@2027-01-11"]);
    expect(out).toMatchObject({ securities: 3, checked: 2, rateLimited: true });
    expect(out.results["NYSE:AAA"]).toEqual({ status: "stored", filings: 1, added: 1 });
    expect(recorded[0]![0]!.securityIds).toEqual(["id-AAA"]);
  });
});
