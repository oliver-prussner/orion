import { describe, expect, it } from "vitest";
import { plainDate, toDecimal } from "@/core/finance";
import type { FirstLook } from "./first-looks";
import { lookAgainDate, lookAgainDue } from "./look-again-date";

const on = plainDate("2026-12-30");

describe("the date a look waits for (D-162)", () => {
  it.each([
    ["Its late February 2027 result", "2027-02-28"],
    ["The February result", "2027-02-28"],
    ["Results are due on 7 January 2027", "2027-01-07"],
    ["Results on January 7, 2027", "2027-01-07"],
    ["After the 4 January 2027 split, or on February guidance", "2027-01-04"],
    ["The trial result, due July to September 2027", "2027-09-30"],
    ["Results in March or April 2027", "2027-04-30"],
    ["The 18 January 2027 vote, the December quarter cash report, or a sale", "2027-01-18"],
    ["The December quarter cash report", "2027-01-31"],
    ["Its licence is granted, due in the first half of 2027", "2027-06-30"],
    ["About 1,000 patients by the end of 2027", "2027-12-31"],
    ["Its December-quarter update in early February 2027 shows rising sales", "2027-02-28"],
    ["The annual results show the September quarter's profit jump lasting", null],
    ["Results in late January and April show bad loans falling", "2027-01-31"],
    ["New targets on 16-17 February", "2027-02-17"],
    ["The gas well result, early in 2027", "2027-03-31"],
    ["The trial result in the first quarter of 2028", "2028-03-31"],
    ["The trial result, about the middle of 2027", "2027-07-31"],
    ["The contract is signed (the early deal ran to 1 December 2026)", null],
    ["The plant contract is announced (the early deal ran to 31 December 2026)", null],
    ["February 2027 results show the 31 December loan limit was met or eased", "2027-02-28"],
    ["March 2027 result shows fees holding after the 1 January rule", "2027-03-31"],
    ["The loan due 1 January 2027 is repaid or extended, and net worth holds in the late February result", "2027-02-28"],
    ["A vote in March 2027, or the result in May 2027", "2027-03-31"],
    ["A vote in March 2027 or the result in May 2027", "2027-03-31"],
    ["Orders grow through 2027 with a margin above 24%", null],
    ["Debt may fall below US$2bn", null],
    ["A takeover bid", null],
    ["A result on 31 February 2027", null],
    ["Settled on 29 February 2027", "2027-02-28"],
  ])("reads %s", (words, expected) => {
    expect(lookAgainDate(words, on)).toBe(expected);
  });

  it("lists looks whose date has gone by, never a full case or one still waiting", () => {
    const look = (ticker: string, lookAgainWhen: string | null, verdict: FirstLook["verdict"] = "set_aside"): FirstLook => ({ exchangeCode: "ASX", ticker, companyName: ticker, lookedOn: on, currency: "AUD", price: toDecimal("1"), priceDate: on, values: null, verdict, reason: "Made-up", lookAgainBelow: null, lookAgainWhen });
    const all = [look("FEB", "The February result"), look("JAN", "Results on 7 January 2027"), look("FULL", "The February result", "full_case"), look("LATE", "Results in May 2027"), look("NONE", null)];
    expect(lookAgainDue(all, plainDate("2027-03-01")).map((d) => [d.look.ticker, d.due])).toEqual([["FEB", "2027-02-28"], ["JAN", "2027-01-07"]]);
    expect(lookAgainDue(all, plainDate("2027-02-28")).map((d) => d.look.ticker)).toEqual(["JAN"]);
  });
});
