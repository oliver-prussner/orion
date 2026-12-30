import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import { newsSince, staleResearch, staleResearchQueue, type StaleEvent, type StaleInput } from "./staleness";

const d = plainDate;
const security = (id: string, held = true) => ({ id, code: `C${id}`, name: `Company ${id}`, held, watched: !held });
const event = (on: string, category: string, materiality: StaleEvent["materiality"] = "notable", title = `${category} ${on}`): StaleEvent => ({ occurredOn: d(on), category, materiality, title, url: null });
const close = (date: string, c: string) => ({ date: d(date), close: toDecimal(c) });

describe("stale research", () => {
  it("is not stale when nothing happened since the work", () => {
    const input: StaleInput = {
      security: security("1"),
      done: { research: d("2026-08-30"), valuation: d("2026-09-01") },
      events: [event("2026-08-20", "results"), event("2026-10-01", "dividend"), event("2026-10-02", "other", "info")],
      closes: [close("2026-08-28", "10"), close("2026-12-18", "10.90")],
    };
    expect(staleResearch(input)).toBeNull();
  });

  it("flags work done before results and a big announcement, newest trigger first", () => {
    const item = staleResearch({
      security: security("1"),
      done: { research: d("2026-07-01"), valuation: d("2026-09-01"), quality_score: d("2026-11-01") },
      events: [event("2026-08-20", "results", "material", "Full-year results"), event("2026-10-05", "capital", "notable", "Placement"), event("2026-10-06", "other", "info")],
      closes: [],
    })!;
    expect(item.stale.map((s) => s.what)).toEqual(["research", "valuation"]);
    expect(item.triggers.map((t) => [t.kind, t.on])).toEqual([
      ["announcement", "2026-10-05"],
      ["results", "2026-08-20"],
    ]);
    expect(item.reason).toBe("research, valuation done before new results, a big announcement");
  });

  it("asks for a look at a valuation Orion cannot follow after 30 days, until someone looked", () => {
    const input: StaleInput = { security: security("1", false), done: { research: d("2026-10-01"), valuation: d("2026-11-01") }, events: [], closes: [] };
    expect(staleResearch(input)).toBeNull();
    expect(staleResearch({ ...input, noFeedAsAt: d("2026-11-30") })).toBeNull();
    const item = staleResearch({ ...input, noFeedAsAt: d("2026-12-01") })!;
    expect(item.stale).toEqual([{ what: "valuation", doneOn: "2026-11-01" }]);
    expect(item.triggers).toMatchObject([{ kind: "no_feed", on: "2026-12-01" }]);
    expect(item.reason).toBe("valuation done before the last 30 days, which Orion has no prices or news for");
    expect(staleResearch({ ...input, noFeedAsAt: d("2026-12-01"), agreedThrough: d("2026-11-20") })).toBeNull();
  });

  it("counts a material event of any category and ignores withdrawn ones", () => {
    const item = staleResearch({
      security: security("1"),
      done: { opportunity_score: d("2026-11-01") },
      events: [event("2026-11-10", "other", "material", "Mine flooded"), { ...event("2026-11-12", "takeover"), status: "withdrawn" }],
      closes: [],
    })!;
    expect(item.triggers).toHaveLength(1);
    expect(item.triggers[0]).toMatchObject({ kind: "announcement", text: "Mine flooded" });
  });

  it("leaves out news and price moves ollie agreed change nothing, but never results (D-068)", () => {
    const input: StaleInput = {
      security: security("1"),
      done: { valuation: d("2026-09-01") },
      events: [event("2026-10-05", "takeover", "material", "Small purchase")],
      // 10.00 at the valuation, 12.00 when the news was read (+20%), 12.60 now (+5% since).
      closes: [close("2026-09-01", "10"), close("2026-10-05", "12"), close("2026-12-18", "12.60")],
      agreedThrough: d("2026-10-05"),
    };
    expect(staleResearch({ ...input, agreedThrough: null })!.triggers).toHaveLength(2);
    expect(staleResearch(input)).toBeNull();
    expect(staleResearch({ ...input, events: [...input.events, event("2026-10-06", "capital")] })!.triggers.map((t) => t.on)).toEqual(["2026-10-06"]);
    expect(staleResearch({ ...input, events: [...input.events, event("2026-09-20", "results")] })!.triggers.map((t) => t.kind)).toEqual(["results"]);
    // Work done after the agreement counts from its own date.
    expect(staleResearch({ ...input, done: { valuation: d("2026-11-01") }, events: [event("2026-11-02", "capital")] })!.triggers).toHaveLength(1);
  });

  it("flags a price move of 10% or more since the work, from the close on or just before its date", () => {
    const base = { security: security("1"), events: [], closes: [close("2026-09-30", "2.00"), close("2026-10-31", "2.10"), close("2026-12-18", "1.78")] };
    // From 2.00 (30 Sep, the close just before 2 Oct) to 1.78: -11%.
    const item = staleResearch({ ...base, done: { valuation: d("2026-10-02") } })!;
    expect(item.triggers).toEqual([{ kind: "price_move", on: "2026-12-18", text: "Price -11.0% since 2026-10-02", url: null }]);
    expect(item.reason).toBe("valuation done before price -11.0% since 2026-10-02");
    // From 2.10 (31 Oct) to 1.78: -15.2%, measured from the older work when both moved.
    const both = staleResearch({ ...base, done: { valuation: d("2026-10-02"), research: d("2026-11-01") } })!;
    expect(both.stale.map((s) => s.what)).toEqual(["valuation", "research"]);
    expect(both.triggers[0]!.text).toBe("Price -11.0% since 2026-10-02");
    // Under 10%: not stale.
    expect(staleResearch({ ...base, done: { valuation: d("2026-12-01") } })).toBeNull();
    // No close near the work's date: the move is not measured.
    expect(staleResearch({ ...base, done: { valuation: d("2026-09-01") } })).toBeNull();
  });

  it("queues holdings first, then the most recent trigger", () => {
    const work = { done: { research: d("2026-06-01") }, closes: [] };
    const queue = staleResearchQueue([
      { ...work, security: security("1", false), events: [event("2026-12-01", "results")] },
      { ...work, security: security("2", true), events: [event("2026-09-01", "results")] },
      { ...work, security: security("3", true), events: [event("2026-11-01", "takeover")] },
      { ...work, security: security("4", true), events: [] },
    ]);
    expect(queue.map((i) => i.securityId)).toEqual(["3", "2", "1"]);
  });
});

describe("news since a waiting draft (D-113)", () => {
  it("finds the newest results or big announcement after the draft, and nothing smaller", () => {
    const events = [event("2027-02-10", "guidance"), event("2027-02-20", "results"), event("2027-02-25", "ownership"), event("2027-02-26", "other", "info")];
    expect(newsSince(d("2027-01-05"), events)).toMatchObject({ kind: "results", on: "2027-02-20" });
    expect(newsSince(d("2027-02-20"), events)).toBeNull();
    // Agreeing that the news changes nothing clears an announcement, never results.
    expect(newsSince(d("2027-01-05"), events.slice(0, 1), d("2027-02-11"))).toBeNull();
    expect(newsSince(d("2027-01-05"), events, d("2027-03-01"))).toMatchObject({ kind: "results" });
  });
});
