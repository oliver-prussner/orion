import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { filingRedFlag, filingTiming, flaggedFilings, isNewToOrion } from "./filing-flags";

const sec = (form: string, items: string[] = []) => ({ kind: "filing" as const, title: `${form}: x`, details: { form, items }, source: "sec-edgar" });
const asx = (title: string) => ({ kind: "announcement" as const, title, details: {}, source: "financial-filings" });

describe("insider sales announced by the company (D-126)", () => {
  const flagOf = (title: string, kind: "announcement" | "insider_trade" = "insider_trade") => filingRedFlag({ kind, title, details: {}, source: "financial-filings" });

  it.each(["Sale of 755,000 shares each by founders", "Managing Director sell-down", "Founder sells 5 million shares", "Directors' share sale", "Disposal of shares by Chairman", "CEO sold part of holding"])("flags %s", (title) => {
    expect(flagOf(title)).toBe("insider_sale");
    expect(flagOf(title, "announcement")).toBe("insider_sale");
  });

  it.each([
    "Change of Director's Interest Notice",
    "Director buys shares",
    "Share sale facility for unmarketable parcels",
    "Directors recommend sale of shares to bidder",
    "Sale of business by management",
    "Employee share plan",
    "Founder has not sold shares",
    "Sale of 9.9% holding by major shareholder",
  ])("leaves %s alone", (title) => {
    expect(flagOf(title)).toBeNull();
  });
});

describe("isNewToOrion", () => {
  const e = (occurredOn: string, retrieved: string) => ({ occurredOn: plainDate(occurredOn), retrievedAt: new Date(`${retrieved}T10:00:00Z`) });
  const day = plainDate("2027-03-31");

  it("counts a filing as news when it, or Orion's copy of it, is recent (D-124)", () => {
    expect(isNewToOrion(e("2027-03-25", "2027-03-25"), day, 7)).toBe(true);
    expect(isNewToOrion(e("2027-03-10", "2027-03-10"), day, 7)).toBe(false);
    // Filed three weeks ago, but Orion only started reading the company this week.
    expect(isNewToOrion(e("2027-03-10", "2027-03-26"), day, 7)).toBe(true);
    expect(isNewToOrion(e("2027-02-13", "2027-03-26"), day, 7)).toBe(false);
  });
});

describe("filing red flags", () => {
  it("reads SEC forms and 8-K items", () => {
    expect(filingRedFlag(sec("NT 10-K"))).toBe("late_report");
    expect(filingRedFlag(sec("NT 10-Q/A"))).toBe("late_report");
    expect(filingRedFlag(sec("8-K", ["4.01", "9.01"]))).toBe("auditor_change");
    expect(filingRedFlag(sec("8-K", ["4.01", "4.02"]))).toBe("restatement");
    expect(filingRedFlag(sec("8-K", ["5.02"]))).toBeNull();
    expect(filingRedFlag(sec("10-K"))).toBeNull();
  });

  it("reads ASX announcement titles", () => {
    expect(filingRedFlag(asx("Change of Auditor"))).toBe("auditor_change");
    expect(filingRedFlag(asx("Resignation of auditor and appointment of replacement"))).toBe("auditor_change");
    expect(filingRedFlag(asx("Delay in lodgement of Annual Report"))).toBe("late_report");
    expect(filingRedFlag(asx("Late lodgement of Appendix 4C"))).toBe("late_report");
    expect(filingRedFlag(asx("Auditor's review report for the half year"))).toBeNull();
    expect(filingRedFlag(asx("Quarterly Activities Report"))).toBeNull();
  });

  it("flags a new class action, not news of how one is going or ended", () => {
    expect(filingRedFlag(asx("Class Action"))).toBe("class_action");
    expect(filingRedFlag(asx("Example Limited: Shareholder class action proceedings filed"))).toBe("class_action");
    for (const later of ["Class action settlement", "Class Action dismissed", "Update on class action", "Class action judgment"]) expect(filingRedFlag(asx(later))).toBeNull();
    // SEC filings are flagged by form and item, never by title.
    expect(filingRedFlag({ ...sec("8-K", ["8.01"]), title: "Class action" })).toBeNull();
  });
});

describe("filing timing", () => {
  const ny = "America/New_York";
  const syd = "Australia/Sydney";
  it("flags Friday after the close, weekends and holiday eves in the exchange's own time", () => {
    // Friday 18 Dec 2026: 16:30 in New York (EST, UTC-5) and 15:59 just before.
    expect(filingTiming(new Date("2026-12-18T21:30:00Z"), ny)).toBe("friday_evening");
    expect(filingTiming(new Date("2026-12-18T20:59:00Z"), ny)).toBeNull();
    // The same instant is Saturday morning in Sydney.
    expect(filingTiming(new Date("2026-12-18T21:30:00Z"), syd)).toBe("weekend");
    // Friday 18 Dec 2026, 17:00 in Sydney (AEDT, UTC+11).
    expect(filingTiming(new Date("2026-12-18T06:00:00Z"), syd)).toBe("friday_evening");
    // Thursday 24 Dec 2026, 17:00 in Sydney; a Thursday evening otherwise is ordinary.
    expect(filingTiming(new Date("2026-12-24T06:00:00Z"), syd)).toBe("holiday_eve");
    expect(filingTiming(new Date("2026-12-17T06:00:00Z"), syd)).toBeNull();
    // New York keeps daylight saving in July (EDT, UTC-4): Friday 17 July 2026 16:05.
    expect(filingTiming(new Date("2026-07-17T20:05:00Z"), ny)).toBe("friday_evening");
  });
});

describe("flaggedFilings", () => {
  it("lists an announcement the source holds twice only once", () => {
    const twice = ["Example Limited: Class Action", "Class Action"].map((title, i) => ({ ...base, id: `x${i}`, ...asx(title), publishedAt: null }));
    expect(flaggedFilings(twice).map((f) => f.eventId)).toEqual(["x0"]);
  });

  const base = { status: "active" as const, materiality: "notable" as const, category: "governance" as const, occurredOn: plainDate("2026-12-18"), url: null, securities: [{ id: "s1", ticker: "EGX", name: "Example", exchangeCode: "NYSE" }] };
  it("keeps red flags at any time, and notable news only when released at a quiet time", () => {
    const events = [
      { ...base, id: "a", ...sec("8-K", ["4.01"]), publishedAt: new Date("2026-12-16T15:00:00Z") },
      { ...base, id: "b", ...sec("8-K", ["5.02"]), publishedAt: new Date("2026-12-18T21:30:00Z") },
      { ...base, id: "c", ...sec("8-K", ["5.02"]), publishedAt: new Date("2026-12-16T15:00:00Z") },
      { ...base, id: "d", ...sec("8-K", ["7.01"]), materiality: "info" as const, publishedAt: new Date("2026-12-18T21:30:00Z") },
      { ...base, id: "e", ...sec("NT 10-K"), status: "withdrawn" as const, publishedAt: null },
      { ...base, id: "f", ...sec("SC 13D"), category: "ownership" as const, publishedAt: new Date("2026-12-18T21:30:00Z") },
    ];
    expect(flaggedFilings(events).map((f) => [f.eventId, f.flag, f.timing])).toEqual([
      ["a", "auditor_change", null],
      ["b", null, "friday_evening"],
    ]);
  });

  it("knows when a late report has come since, for the same company and the same report", () => {
    const notice = { ...base, id: "n", ...sec("NT 10-Q"), publishedAt: null };
    const report = { ...base, id: "q", ...sec("10-Q"), occurredOn: plainDate("2026-12-23"), publishedAt: null };
    const arrived = (known: Parameters<typeof flaggedFilings>[0]) => flaggedFilings([notice], known).map((f) => f.arrivedOn);
    expect(arrived([notice, report])).toEqual(["2026-12-23"]);
    expect(arrived([notice])).toEqual([undefined]);
    expect(arrived([notice, { ...report, occurredOn: plainDate("2026-09-20") }, { ...report, ...sec("10-K") }, { ...report, securities: [{ ...base.securities[0]!, id: "s2" }] }])).toEqual([undefined]);
  });
});
