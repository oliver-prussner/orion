import { describe, expect, it } from "vitest";
import { toDecimal } from "@/core/finance";
import { epochDay } from "@/core/marketdata";
import { eventChange, eventLine, isMaterialDeal, passesPart, reactionTo, summariseEvents, usual, yearChange, type EventSummary } from "./event-backtest";
import type { PriceSeries } from "./signal-backtest";

const d = toDecimal;
const series = (rows: [string, number][]): PriceSeries => ({ days: rows.map(([x]) => epochDay(x)), prices: rows.map(([, p]) => p * 10_000), breaks: [] });

describe("isMaterialDeal", () => {
  it("takes an announced agreement and leaves out loans, share sales and takeovers", () => {
    expect(isMaterialDeal(["1.01", "7.01", "9.01"])).toBe(true);
    expect(isMaterialDeal(["1.01", "9.01"])).toBe(false);
    expect(isMaterialDeal(["1.01", "2.03", "8.01"])).toBe(false);
    expect(isMaterialDeal(["8.01"])).toBe(false);
  });
});

describe("prices around an event", () => {
  const s = series([["2020-03-02", 10], ["2021-03-01", 5], ["2021-03-03", 6], ["2021-03-04", 6.5], ["2022-03-04", 13]]);
  const day = epochDay("2021-03-02");
  it("measures the jump from the close before the notice to the first one after it", () => {
    expect(reactionTo(s, day)?.toFixed(2)).toBe("0.20");
    // The close on the notice's own day may be from before or after it, so it is not used.
    expect(reactionTo(s, epochDay("2021-03-03"))?.toFixed(2)).toBe("0.30");
    expect(reactionTo(s, epochDay("2021-08-01"))).toBeNull();
  });
  it("measures the year before", () => {
    expect(yearChange(s, day)?.toFixed(2)).toBe("-0.50");
    expect(yearChange(s, epochDay("2020-03-02"))).toBeNull();
  });
  it("buys after the event's day and compares with the fund over the same months", () => {
    const fund = series([["2021-03-03", 100], ["2022-03-03", 110]]);
    const r = eventChange(s, fund, day, 12)!;
    expect([r.change.toFixed(4), r.index.toFixed(2)]).toEqual(["1.1667", "0.10"]);
  });
});

describe("the pass mark", () => {
  it("compares each share with what was usual for its size and month", () => {
    const u = usual([d(2), d(0), d("-0.6"), d("0.2")])!;
    expect([u.mean, u.doubled, u.halved].map(String)).toEqual(["0.4", "0.25", "0.25"]);
    const s = summariseEvents([{ change: d(1), index: d("0.1"), usual: u }, { change: d("-0.5"), index: d("0.1"), usual: u }])!;
    expect([s.mean, s.overIndex, s.overUsual, s.doubled, s.halved].map(String)).toEqual(["0.25", "0.15", "-0.15", "0.5", "0.5"]);
    expect(eventLine(s)).toBe("2 bought, mean 25.0%, over index 15.0%, over usual -15.0%, doubled 50.0% (usual 25.0%), halved 50.0% (usual 25.0%) no");
  });
  it("needs enough events, a better average, more doublers and a better balance", () => {
    const good: EventSummary = { measured: 100, mean: d("0.2"), overIndex: d(0), overUsual: d("0.01"), doubled: d("0.12"), usualDoubled: d("0.1"), halved: d("0.1"), usualHalved: d("0.1") };
    expect(passesPart(good)).toBe(true);
    for (const worse of [{ measured: 99 }, { overUsual: d(0) }, { doubled: d("0.119") }, { halved: d("0.12") }]) expect(passesPart({ ...good, ...worse })).toBe(false);
    expect(passesPart(null)).toBe(false);
  });
});
