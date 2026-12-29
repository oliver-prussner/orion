import { describe, expect, it } from "vitest";
import { addDays, plainDate, toDecimal } from "@/core/finance";
import { newsLikeFall } from "./news-like-fall";

// Made-up prices: ten quiet days at 10 on 100 shares a day, then one more day.
const start = plainDate("2027-02-01");
const quiet = Array.from({ length: 10 }, (_, i) => ({ date: addDays(start, i), close: toDecimal("10"), volume: toDecimal("100") }));
const then = (close: string, volume: string | null, on = 10) => [...quiet, { date: addDays(start, on), close: toDecimal(close), volume: volume === null ? null : toDecimal(volume) }];
const valued = addDays(start, 5);

describe("newsLikeFall (D-116)", () => {
  it("finds a fall of 10% or more on heavy trading after the valuation", () => {
    // 8.5 against 10 is a fall of 15%; 500 shares is 5 times and 4,250 in money 4.25 times the usual.
    expect(newsLikeFall(then("8.5", "500"), valued)).toEqual({ on: "2027-02-11", text: "the share fell 15% in a day on heavy trading, for a reason Orion has not seen" });
    expect(newsLikeFall(then("8.5", "500"), plainDate("2027-02-11"))).toBeNull();
  });

  it("ignores small falls, rises, quiet trading, splits and long halts", () => {
    expect(newsLikeFall(then("9.2", "500"), valued)).toBeNull();
    expect(newsLikeFall(then("12", "500"), valued)).toBeNull();
    expect(newsLikeFall(then("8.5", "150"), valued)).toBeNull();
    expect(newsLikeFall(then("8.5", null), valued)).toBeNull();
    // A five for one split: five times the shares, the same money.
    expect(newsLikeFall(then("2", "500"), valued)).toBeNull();
    expect(newsLikeFall(then("8.5", "500", 30), valued)).toBeNull();
  });
});
