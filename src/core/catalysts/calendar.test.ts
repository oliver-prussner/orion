import { describe, expect, it } from "vitest";
import { plainDate, type PlainDate } from "@/core/finance";
import type { ThesisPillar } from "@/core/theses/structure";
import { buildCalendar, expectedCompanyDates, isMiner, marketDates, pastReportOf, watchFor, type CompanyInput } from "./calendar";

const d = (s: string) => plainDate(s);
const KEY = "00000000-0000-4000-8000-000000000001";
const pillars: ThesisPillar[] = [
  { title: "Margins hold", killCriteria: "Gross margin below 30% for two years", indicators: [{ key: KEY, kind: "metric", label: "Gross margin", metric: "gross_margin", comparator: "at_least", threshold: "0.3" }] },
  { title: "Funded to production", killCriteria: "Cash runway under four quarters", indicators: [] },
  { title: "Income", killCriteria: "Dividend cut", indicators: [] },
];
const asx = (over: Partial<CompanyInput> = {}): CompanyInput => ({
  securityId: "s1",
  ticker: "AAA",
  market: "ASX",
  yearEnd: { month: 6, day: 30, assumed: true },
  quarterlyReporter: false,
  past: [],
  pillars,
  ...over,
});

describe("expectedCompanyDates", () => {
  it("uses the latest dates the ASX rules allow when nothing was seen", () => {
    const got = expectedCompanyDates(asx(), d("2027-01-01"), d("2027-12-31"));
    expect(got.map((e) => [e.kind, e.eventDate])).toEqual([
      ["results", "2027-08-31"],
      ["half_year_results", "2027-02-28"],
      ["agm", "2027-11-30"],
    ]);
    expect(got[0]).toMatchObject({ confirmed: false, manual: false, title: "Full-year results (Appendix 4E), period ended 30 June 2027 (expected)" });
    expect(got[0]!.sourceDescription).toBe("Latest date allowed (ASX Listing Rule 4.3A: within two months of the year's end). Year end assumed to be 30/6.");
    expect(got[0]!.watch).toEqual(["Margins hold: the new figures test Gross margin"]);
  });

  it("expects a report a year after last year's, and skips one already out", () => {
    const past = [
      { kind: "results" as const, date: d("2026-08-20") },
      { kind: "half_year_results" as const, date: d("2027-02-18") },
    ];
    const got = expectedCompanyDates(asx({ past }), d("2027-01-01"), d("2027-12-31"));
    expect(got.find((e) => e.kind === "results")).toMatchObject({ eventDate: "2027-08-19", sourceDescription: "52 weeks after last year's (20 August 2026); due by 31 August 2027. Year end assumed to be 30/6." });
    expect(got.find((e) => e.kind === "half_year_results")).toBeUndefined();
  });

  it("falls back to the deadline when last year's date has passed and this year's is not out", () => {
    const got = expectedCompanyDates(asx({ past: [{ kind: "results", date: d("2026-08-20") }] }), d("2027-08-25"), d("2027-09-30"));
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ kind: "results", eventDate: "2027-08-31" });
    expect(got[0]!.sourceDescription).toContain("this one has not been seen yet");
  });

  it("expects a mining company's quarterly activities report whether or not one was seen", () => {
    const got = expectedCompanyDates(asx({ quarterlyReporter: "mining", past: [{ kind: "quarterly_report", date: d("2027-01-28") }] }), d("2027-01-29"), d("2027-05-31")).filter((e) => e.kind === "quarterly_report");
    expect(got.map((e) => [e.eventDate, e.title])).toEqual([["2027-04-30", "Quarterly activities report, period ended 31 March 2027 (expected)"]]);
    expect(isMiner("Made-up Resources Ltd", "Materials")).toBe(true);
    expect(isMiner("Made-up Gold Ltd", null)).toBe(true);
    expect(isMiner("Made-up Gas Networks", "Utilities")).toBe(false);
    expect(isMiner("Made-up Packaging Ltd", "Materials")).toBe(false);
  });

  it("adds quarterly cash flow reports for quarterly reporters, a month after each quarter", () => {
    const got = expectedCompanyDates(asx({ quarterlyReporter: true }), d("2027-01-01"), d("2027-05-31"));
    expect(got.filter((e) => e.kind === "quarterly_report").map((e) => e.eventDate)).toEqual(["2027-01-31", "2027-04-30"]);
    expect(got.find((e) => e.kind === "quarterly_report")!.watch).toEqual(['Funded to production: kill criteria "Cash runway under four quarters"']);
  });

  it("uses SEC deadlines for a US company with a September year end", () => {
    const got = expectedCompanyDates(asx({ market: "US", yearEnd: { month: 9, day: 30, assumed: false } }), d("2027-01-01"), d("2027-12-31"));
    expect(got.map((e) => [e.kind, e.eventDate])).toEqual([
      ["annual_filing", "2027-12-29"],
      ["quarterly_filing", "2027-02-14"],
      ["quarterly_filing", "2027-05-15"],
      ["quarterly_filing", "2027-08-14"],
    ]);
    expect(got[0]!.sourceDescription).not.toContain("assumed");
  });

  it("expects a US company's results on last year's weekday, in place of the later report deadline", () => {
    const past = [
      { kind: "earnings" as const, date: d("2026-01-06") }, // an early hint, not the results
      { kind: "earnings" as const, date: d("2026-01-28") }, // a Wednesday
      { kind: "annual_filing" as const, date: d("2026-02-10") },
      { kind: "quarterly_filing" as const, date: d("2026-05-01") }, // no announcement that quarter
    ];
    const us = asx({ market: "US", yearEnd: { month: 12, day: 31, assumed: false }, past });
    const got = expectedCompanyDates(us, d("2027-01-01"), d("2027-06-30"));
    expect(got.map((e) => [e.kind, e.eventDate, e.title])).toEqual([
      ["results", "2027-01-27", "Results, period ended 31 December 2026 (expected)"],
      ["quarterly_filing", "2027-04-30", "Quarterly report (Form 10-Q), period ended 31 March 2027 (expected)"],
    ]);
    expect(got[0]!.watch).toHaveLength(1);
    // Results out, report still to come; and last year's day passed without results.
    expect(expectedCompanyDates({ ...us, past: [...past, { kind: "earnings", date: d("2027-01-26") }] }, d("2027-01-27"), d("2027-03-31")).map((e) => [e.kind, e.eventDate])).toEqual([["annual_filing", "2027-02-09"]]);
    expect(expectedCompanyDates(us, d("2027-02-01"), d("2027-03-31")).map((e) => [e.kind, e.eventDate])).toEqual([["annual_filing", "2027-02-09"]]);
  });

  it("expects early results of a company whose quarter closes weeks before the month's end", () => {
    // A 12-week quarter: results on 5 March for a quarter counted to 28 February, the 10-Q six days later.
    const c = { securityId: "s", ticker: "EARLY", market: "US" as const, yearEnd: { month: 8, day: 31, assumed: false }, quarterlyReporter: false, pillars: [] };
    const past = [{ kind: "earnings" as const, date: d("2026-03-05") }, { kind: "quarterly_filing" as const, date: d("2026-03-11") }];
    expect(expectedCompanyDates({ ...c, past }, d("2026-12-30"), d("2027-03-31")).map((e) => [e.kind, e.eventDate])).toContainEqual(["results", "2027-03-04"]);
    // A hint long before the report is still not the results.
    expect(expectedCompanyDates({ ...c, past: [past[0]!, { kind: "quarterly_filing", date: d("2026-04-08") }] }, d("2026-12-30"), d("2027-04-20")).filter((e) => e.kind === "results")).toEqual([]);
  });

  it("gives nothing for other markets", () => {
    expect(expectedCompanyDates(asx({ market: "other" }), d("2027-01-01"), d("2027-12-31"))).toEqual([]);
  });
});

describe("watchFor", () => {
  it("matches dividend dates to income pillars and rate decisions to none", () => {
    expect(watchFor("ex_dividend", pillars)).toEqual(['Income: kill criteria "Dividend cut"']);
    expect(watchFor("rate_decision", pillars)).toEqual([]);
  });
});

describe("marketDates", () => {
  it("lists RBA decisions and the S&P/ASX rebalance timetable", () => {
    const got = marketDates(d("2027-03-01"), d("2027-03-31"));
    expect(got.map((e) => [e.kind, e.eventDate, e.confirmed])).toEqual([
      ["rate_decision", "2027-03-23", true],
      ["index_rebalance", "2027-03-05", false],
      ["index_rebalance", "2027-03-22", false],
    ]);
  });

  it("matches S&P DJI's September 2026 announcement (4 September, effective 21 September)", () => {
    expect(marketDates(d("2026-09-01"), d("2026-09-30")).filter((e) => e.kind === "index_rebalance").map((e) => e.eventDate)).toEqual(["2026-09-04", "2026-09-21"]);
  });
});

describe("buildCalendar", () => {
  it("lets a typed-in results date replace the expected one, adds dividends and sorts soonest first", () => {
    const got = buildCalendar({
      from: d("2027-08-01"),
      to: d("2027-09-30"),
      companies: [asx()],
      dividends: [{ securityId: "s1", ticker: "AAA", exDate: d("2027-09-01"), payDate: d("2027-09-20"), provider: "eodhd" }],
      manual: [{ id: "m1", securityId: "s1", ticker: "AAA", kind: "results", eventDate: d("2027-08-19") as PlainDate, confirmed: true, title: "FY27 results", sourceDescription: "Company calendar", sourceUrl: null }],
      market: true,
    });
    expect(got.map((e) => [e.id.split(":")[0], e.kind, e.eventDate])).toEqual([
      ["market", "rate_decision", "2027-08-10"],
      ["m1", "results", "2027-08-19"],
      ["dividend", "ex_dividend", "2027-09-01"],
      ["market", "index_rebalance", "2027-09-03"],
      ["dividend", "dividend_payment", "2027-09-20"],
      ["market", "index_rebalance", "2027-09-20"],
      ["market", "rate_decision", "2027-09-28"],
    ]);
    expect(got.find((e) => e.id === "m1")).toMatchObject({ manual: true, watch: ["Margins hold: the new figures test Gross margin"] });
  });
});

describe("pastReportOf", () => {
  it.each([
    [{ kind: "filing", title: "10-K", details: { form: "10-K" } }, "annual_filing"],
    [{ kind: "filing", title: "10-Q", details: { form: "10-Q" } }, "quarterly_filing"],
    [{ kind: "filing", title: "8-K", details: { form: "8-K" } }, null],
    [{ kind: "announcement", title: "Appendix 4E and Annual Report", details: {} }, "results"],
    [{ kind: "announcement", title: "Half-Year Results Presentation", details: {} }, "half_year_results"],
    [{ kind: "announcement", title: "December 2026 Quarterly Report", details: {} }, "quarterly_report"],
    [{ kind: "announcement", title: "Quarterly Activities Report and Appendix 5B", details: {} }, "quarterly_report"],
    [{ kind: "announcement", title: "Results of AGM", details: {} }, "agm"],
    [{ kind: "announcement", title: "Notice of Annual General Meeting", details: {} }, null],
    [{ kind: "insider_trade", title: "Appendix 4E", details: {} }, null],
  ])("%o → %s", (e, kind) => {
    expect(pastReportOf(e)).toBe(kind);
  });
});

describe("dates from accepted research", () => {
  const from = d("2027-01-01");
  const to = d("2027-06-30");
  const said = (date: string, description: string, confirmed = false, whatToWatch?: string) => ({ securityId: "s1", ticker: "AAA", date: d(date), confirmed, description, whatToWatch, asOf: d("2026-12-20") });
  const build = (research: ReturnType<typeof said>[], company: Partial<CompanyInput> = {}, manual: Parameters<typeof buildCalendar>[0]["manual"] = []) =>
    buildCalendar({ from, to, companies: [asx(company)], dividends: [], manual, market: false, research }).map((e) => [e.eventDate, e.kind, e.confirmed, e.title]);

  it("adds events, and says when only the month is known", () => {
    expect(build([said("2027-03-10", "Court ruling on the plant"), said("2027-04-01", "Results of the phase 2 trial")])).toEqual([
      ["2027-02-28", "half_year_results", false, "Half-year results (Appendix 4D), period ended 31 December 2026 (expected)"],
      ["2027-03-10", "other", false, "Court ruling on the plant (expected)"],
      ["2027-04-01", "other", false, "Results of the phase 2 trial (expected)"],
    ]);
    const [entry] = buildCalendar({ from: d("2027-04-01"), to, companies: [asx()], dividends: [], manual: [], market: false, research: [said("2027-04-01", "Plant opens", false, "First shipment")] });
    expect(entry).toMatchObject({ sourceDescription: "Your accepted research of 20 December 2026; the day may not be known, only the month", watch: ["First shipment"] });
  });

  it("uses an announced results day, or a worked-out one in place of a bare deadline", () => {
    expect(build([said("2027-02-17", "Half-year result", true)])).toEqual([["2027-02-17", "results", true, "Half-year result"]]);
    expect(build([said("2027-02-23", "Half-year result, likely in late February")])).toEqual([["2027-02-23", "results", false, "Half-year result, likely in late February"]]);
    // Only the month: the ordinary expectation says more.
    expect(build([said("2027-02-01", "Half-year result")]).map((e) => e[0])).toEqual(["2027-02-28"]);
    // Last year's pattern beats a guess, not an announcement.
    const past = [{ kind: "half_year_results" as const, date: d("2026-02-19") }];
    expect(build([said("2027-02-23", "Half-year result")], { past }).map((e) => e[0])).toEqual(["2027-02-18"]);
    expect(build([said("2027-02-23", "Half-year result", true)], { past }).map((e) => e[0])).toEqual(["2027-02-23"]);
  });

  it("gives way to a date typed in", () => {
    const typed = { id: "m1", securityId: "s1", ticker: "AAA", kind: "results" as const, eventDate: d("2027-02-16"), confirmed: true, title: "Half-year results", sourceDescription: "Company", sourceUrl: null };
    expect(build([said("2027-02-17", "Half-year result", true)], {}, [typed]).map((e) => e[0])).toEqual(["2027-02-16"]);
    const same = { ...typed, kind: "other" as const, eventDate: d("2027-03-10"), title: "Court ruling" };
    expect(build([said("2027-03-10", "Court ruling")], {}, [same]).filter((e) => e[0] === "2027-03-10")).toHaveLength(1);
  });
});
