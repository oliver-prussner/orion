import { describe, expect, it } from "vitest";
import { plainDate, type PlainDate } from "./dates";
import { toDecimal } from "./decimal";
import { closeNear, pickOutcome, picksTrackRecord, type PickPriceFacts, type RecordedPick } from "./pick-track-record";

const D = (v: string) => toDecimal(v);
const close = (date: string, value: string, currency = "AUD") => ({ date: plainDate(date), close: D(value), currency });

const pick = (id: string, over: Partial<RecordedPick> = {}): RecordedPick => ({
  id,
  securityId: id,
  code: id,
  weekOf: plainDate("2026-01-05"),
  entryDate: plainDate("2026-01-02"),
  entryPrice: D("10"),
  currency: "AUD",
  benchmarkSecurityId: "BM",
  benchmarkLabel: "ASX 200 (STW)",
  topReason: "Cheap",
  bearCase: "Demand falls",
  provenWrongIf: "Margins below 10%",
  ...over,
});

const facts = (closes: Record<string, ReturnType<typeof close>[]>, extra: Partial<PickPriceFacts> = {}): PickPriceFacts => ({
  closes: new Map(Object.entries(closes)),
  splits: new Map(),
  dividends: new Map(),
  read: new Map(),
  ...extra,
});

const today: PlainDate = plainDate("2026-08-01");

describe("closeNear", () => {
  it("takes the last close on or before the date, within ten days", () => {
    const cs = [close("2026-03-20", "1"), close("2026-03-30", "2"), close("2026-04-03", "3")];
    expect(closeNear(cs, plainDate("2026-04-02"))?.close.toString()).toBe("2");
    expect(closeNear([close("2026-03-20", "1")], plainDate("2026-04-02"))).toBeNull();
  });
});

describe("pickOutcome", () => {
  const read = { from: plainDate("2026-01-02"), to: plainDate("2026-03-29") };

  it("leaves dividends out on both sides unless both were read for the whole time (D-122)", () => {
    const dividend = (day: string) => [{ exDate: plainDate(day), amount: D("1"), currency: "AUD" }];
    const outcome = (windows: Record<string, typeof read>) => {
      const o = pickOutcome(pick("A"), 3, today, facts(
        { A: [close("2026-04-01", "11")], BM: [close("2026-01-02", "50"), close("2026-04-02", "50")] },
        { dividends: new Map([["A", dividend("2026-02-10")], ["BM", dividend("2026-03-10")]]), read: new Map(Object.entries(windows)) },
      ));
      return o.status === "done" ? [o.pickReturn.toString(), o.benchmarkReturn?.toString()] : o.status;
    };
    // 10 -> 11 is 10%, or 20% with the dividend of 1; the fund stayed at 50, or made 2% with its own.
    expect(outcome({ A: read, BM: read })).toEqual(["0.2", "0.02"]);
    expect(outcome({ BM: read })).toEqual(["0.1", "0"]);
    expect(outcome({ A: { ...read, from: plainDate("2026-01-04") }, BM: read })).toEqual(["0.1", "0"]);
    expect(outcome({ A: read, BM: { ...read, to: plainDate("2026-02-01") } })).toEqual(["0.1", "0"]);
  });

  it("measures total return against the benchmark over the same dates (hand-worked)", () => {
    // Pick: 10 -> 11.50 by 2 Apr with a 0.20 dividend = (11.50 + 0.20) / 10 - 1 = 17%.
    // Benchmark: 50 -> 52 = 4%. Excess 13 points.
    const f = facts(
      { A: [close("2026-04-01", "11.50")], BM: [close("2026-01-02", "50"), close("2026-04-02", "52")] },
      { dividends: new Map([["A", [{ exDate: plainDate("2026-02-10"), amount: D("0.20"), currency: "AUD" }]]]), read: new Map(["A", "BM"].map((id) => [id, read])) },
    );
    const o = pickOutcome(pick("A"), 3, today, f);
    expect(o.status).toBe("done");
    if (o.status !== "done") return;
    expect(o.due).toBe("2026-04-02");
    expect(o.exitDate).toBe("2026-04-01");
    expect(o.pickReturn.toString()).toBe("0.17");
    expect(o.benchmarkReturn?.toString()).toBe("0.04");
    expect(o.excess?.toString()).toBe("0.13");
  });

  it("counts a split so a 2-for-1 is not a halving", () => {
    // 10 -> 2-for-1 -> 6 a share: 2 x 6 = 12, a 20% return.
    const f = facts({ A: [close("2026-04-02", "6")], BM: [] }, { splits: new Map([["A", [{ exDate: plainDate("2026-02-01"), from: D("1"), to: D("2") }]]]) });
    const o = pickOutcome(pick("A"), 3, today, f);
    expect(o.status === "done" && o.pickReturn.toString()).toBe("0.2");
    expect(o.status === "done" && o.benchmarkReturn).toBeNull();
  });

  it("waits until the horizon has passed, and says when a price is missing", () => {
    expect(pickOutcome(pick("A"), 12, today, facts({})).status).toBe("pending");
    expect(pickOutcome(pick("A"), 3, today, facts({ A: [close("2026-03-01", "11")] })).status).toBe("no_price");
    // A close in another currency is not compared.
    expect(pickOutcome(pick("A"), 3, today, facts({ A: [close("2026-04-02", "11", "USD")] })).status).toBe("no_price");
  });
});

describe("picksTrackRecord", () => {
  it("gives hit rate and averages per horizon and lists misses worst first", () => {
    const f = facts({
      // A beats (10 -> 12 = +20% vs +4%), B loses (10 -> 9 = -10% vs +4%), C has no benchmark start (+5%).
      A: [close("2026-04-02", "12"), close("2026-07-02", "13")],
      B: [close("2026-04-02", "9"), close("2026-07-02", "9.5")],
      C: [close("2026-04-02", "10.50")],
      BM: [close("2026-01-02", "50"), close("2026-04-02", "52"), close("2026-07-02", "55")],
      BM2: [close("2026-04-02", "1")],
    });
    const r = picksTrackRecord([pick("A"), pick("B"), pick("C", { benchmarkSecurityId: "BM2" })], today, f);
    const three = r.horizons.find((h) => h.months === 3)!;
    expect(three).toMatchObject({ measured: 3, compared: 2, hits: 1, pending: 0, missingPrice: 0 });
    expect(three.hitRate?.toString()).toBe("0.5");
    // (20 - 10 + 5) / 3 = 5%; benchmark 4%; excess (16 - 14) / 2 = 1%.
    expect(three.averageReturn?.toString()).toBe("0.05");
    expect(three.averageBenchmarkReturn?.toString()).toBe("0.04");
    expect(three.averageExcess?.toString()).toBe("0.01");
    const six = r.horizons.find((h) => h.months === 6)!;
    // A: +30% vs +10%; B: -5% vs +10%; C: no close.
    expect(six).toMatchObject({ measured: 2, compared: 2, hits: 1, missingPrice: 1 });
    expect(r.horizons.find((h) => h.months === 12)).toMatchObject({ measured: 0, pending: 3, hitRate: null, averageReturn: null });
    // B's longest measured horizon is 6 months: -5% vs +10%.
    expect(r.misses.map((m) => [m.pick.code, m.months, m.excess?.toString()])).toEqual([["B", 6, "-0.15"]]);
  });

  it("counts a loss as a miss when there is no benchmark to compare", () => {
    const r = picksTrackRecord([pick("A", { benchmarkSecurityId: null })], today, facts({ A: [close("2026-04-02", "8")] }));
    expect(r.misses.map((m) => m.pick.code)).toEqual(["A"]);
    expect(r.horizons[0]).toMatchObject({ measured: 1, compared: 0, hitRate: null });
  });
});
