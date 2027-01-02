import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { isPaperwork, readableTitle, readMateriality, withoutRepeats } from "./routine";

const FF = "financial-filings";
const sec = { id: "s1", ticker: "MUM", name: "MADE-UP MINING LIMITED", exchangeCode: "ASX" };
const event = (id: string, title: string, source = FF, url = `https://example.com/${id}`) => ({ id, title, source, url, occurredOn: plainDate("2026-12-23"), securities: [sec] });

describe("readMateriality", () => {
  it.each(["MUM Cleansing Notice - A Person", "Application for quotation of securities - MUM", "Notification regarding unquoted securities - MUM", "Notice under Section 708A", "Update - Notification of buy-back - MUM"])(
    "treats %s as routine",
    (title) => expect(readMateriality(FF, title, "material")).toBe("info"),
  );

  it("caps a standard director form at notable but leaves a headline about a sale alone", () => {
    expect(readMateriality(FF, "Change of Director's Interest Notice x 6", "material")).toBe("notable");
    expect(readMateriality(FF, "Appendix 3Y - Made-up Name", "material")).toBe("notable");
    expect(readMateriality(FF, "FORM 4", "material")).toBe("notable");
    expect(readMateriality(FF, "Sale of shares by founders", "material")).toBe("material");
    expect(readMateriality(FF, "Sale of 755,000 shares each by founders", "material")).toBe("material");
  });

  it("keeps raisings, deals and other sources as stored", () => {
    expect(readMateriality(FF, "Proposed issue of securities - MUM", "notable")).toBe("notable");
    expect(readMateriality(FF, "Notification of buy-back - MUM", "notable")).toBe("notable");
    expect(readMateriality(FF, "Acquisition of Example Project", "material")).toBe("material");
    expect(readMateriality("manual", "Cleansing Notice", "material")).toBe("material");
  });
});

describe("readableTitle", () => {
  it("names the form and writes an insider's name normally", () => {
    const e = { title: "4: MADEUP ANNA J (director) bought 1,000 shares", details: { form: "4", insider: { owner: "MADEUP ANNA J" } } };
    expect(readableTitle(e)).toBe("Madeup Anna J (director) bought 1,000 shares");
    const plain = (title: string, form = "4") => readableTitle({ ...e, title, details: { form, insider: { owner: "Madeup Anna" } } });
    expect(plain("4: Madeup Anna (director) sold 30,463 shares for about US$3,915,375 under a 10b5-1 plan")).toBe("Madeup Anna (director) sold 30,463 shares for about US$3.9 million under a plan set in advance");
    expect(plain("4: Madeup Anna (director) sold 439 shares for about US$56,947")).toBe("Madeup Anna (director) sold 439 shares for about US$56,947");
    expect(plain("4: Madeup Anna (director) grant, option exercise or tax withholding only")).toBe("Madeup Anna (director) had a share award, option exercise or tax withholding, with nothing traded");
    expect(plain("4/A: insider trade by a director, officer or 10% holder (amended)", "4/A")).toBe("A director, officer or 10% holder reported a change in their shares (corrected form)");
    expect(readableTitle({ ...e, title: "4: McMade Anna (CEO) sold", details: { form: "4", insider: { owner: "McMade Anna" } } })).toBe("McMade Anna (CEO) sold");
    expect(readableTitle({ ...e, title: "4: Madeup Anna (PRESIDENT & CEO, TECHNOLOGY) sold 10 shares", details: { form: "4", insider: { owner: "Madeup Anna" } } })).toBe("Madeup Anna (President & CEO, Technology) sold 10 shares");
    expect(readableTitle({ title: "CSL enters an agreement", details: {} })).toBe("CSL enters an agreement");
    const filed = (form: string, what: string) => readableTitle({ title: `${form}: ${what}`, details: { form } });
    expect(filed("10-Q", "quarterly report")).toBe("Quarterly report (10-Q)");
    expect(filed("10-K/A", "annual report (amended)")).toBe("Annual report, amended (10-K/A)");
    expect(filed("NT 10-Q", "late filing notice: the 10-Q will be late")).toBe("Its quarterly report will be late (NT 10-Q)");
    expect(filed("SC 13D", "Example Fund holds 6.1% and may seek a say in the company")).toBe("Example Fund holds 6.1% and may seek a say in the company (SC 13D)");
    const own = { title: "Made-up Mining Limited: Class Action", details: {}, securities: [sec] };
    expect(readableTitle(own)).toBe("Class Action");
    expect(readableTitle({ ...own, title: `Proposed issue of securities - ${sec.ticker}` })).toBe("Proposed issue of securities");
    expect(readableTitle({ ...own, securities: [sec, { ...sec, id: "s2", name: "OTHER LTD", ticker: "OTH" }] })).toBe(own.title);
    expect(readableTitle({ ...own, title: "Update: Class Action" })).toBe("Update: Class Action");
  });
});

describe("isPaperwork", () => {
  it("folds a small first short position and a bare US form, and keeps a change or a big one", () => {
    const short = (title: string, materiality: "info" | "notable" | "material") => isPaperwork({ source: "asic-shorts", kind: "short_position", title, materiality });
    expect(short("Short position 0.04% of shares", "info")).toBe(true);
    expect(short("Short position 5.48% of shares", "notable")).toBe(false);
    expect(short("Short position 14.61% of shares", "material")).toBe(false);
    expect(short("Short position down to 0.90% of shares (from 2.10%)", "info")).toBe(false);
    const form = { source: FF, kind: "announcement", title: "6-K - MADE-UP MINING Ltd", materiality: "info", details: {} } as const;
    expect(isPaperwork(form)).toBe(true);
    expect(readableTitle(form)).toBe("Copy of its news filed in the US (form 6-K)");
    expect(isPaperwork({ ...form, title: "6-K: results for the half year" })).toBe(false);
  });
});

describe("a notice Orion could not read", () => {
  it("says so without the reason", () => {
    expect(readableTitle({ title: "Substantial holder notice not read: a field of the form is missing", details: {} })).toBe("Substantial holder notice, which Orion could not read");
  });
});

describe("director forms", () => {
  it("say whose shares changed", () => {
    const say = (title: string) => readableTitle({ title, details: {} });
    expect(say("Appendix 3Y Person")).toBe("Change in a director's shares: Person");
    expect(say("Anna Person Appendix 3Y")).toBe("Change in a director's shares: Anna Person");
    expect(say("Appendix 3Y - Anna Person")).toBe("Change in a director's shares: Anna Person");
    expect(say("Change of Director's Interest Notice")).toBe("Change in a director's shares");
    expect(say("Change of Directors Interest Notice X 2")).toBe("Change in 2 directors' shares");
    expect(say("Change of Director's Interest Notices x 2 - Options Expiry")).toBe("Change in 2 directors' shares: Options Expiry");
    expect(say("Initial Director's Interest Notice - Anna Person")).toBe("A new director's shares: Anna Person");
    expect(say("Appendix 3Z Person")).toBe("A departing director's shares: Person");
    expect(say("Sale of 1,000 shares by a director")).toBe("Sale of 1,000 shares by a director");
  });
  it("count as a form wherever the form's name stands", () => {
    expect(readMateriality(FF, "Anna Person Appendix 3Y", "material")).toBe("notable");
  });
});

describe("US filings", () => {
  it("are named in words, without a pointer in place of a job", () => {
    const say = (form: string, what: string) => readableTitle({ title: `${form}: ${what}`, details: { form } });
    expect(say("8-K", "material agreement; Regulation FD disclosure")).toBe("Material agreement; information shared with all investors at once (8-K)");
    expect(say("8-K", "results of operations")).toBe("Results (8-K)");
    expect(say("4", "Madeup Anna (See Remarks) sold 9,000 shares for about US$168,000")).toBe("Madeup Anna sold 9,000 shares for about US$168,000");
  });
});

describe("short positions", () => {
  it("are said in a sentence", () => {
    const say = (title: string) => readableTitle({ title, details: {} });
    expect(say("Short position 14.61% of shares")).toBe("14.6% of its shares are sold short");
    expect(say("Short position 0.04% of shares")).toBe("0.04% of its shares are sold short");
    expect(say("Short position up to 6.10% of shares (from 4.90%)")).toBe("Shares sold short rose to 6.1% of all its shares, from 4.9%");
    expect(say("Short position down to 0.90% of shares (from 2.10%)")).toBe("Shares sold short fell to 0.9% of all its shares, from 2.1%");
  });
});

describe("withoutRepeats", () => {
  const ids = (events: ReturnType<typeof event>[]) => withoutRepeats(events).map((e) => e.id);

  it("leaves out a stored US filing that names someone else", () => {
    const mention = (id: string, quote: string) => ({ ...event(id, `Example Inc. names MUM in a US filing: "${quote}"`, "sec-mentions"), securities: [{ ...sec, name: "MUM LIMITED" }], details: { record: "filing_mention", quote } });
    expect(ids([mention("law", "the Mining Use Mandate (“MUM”), which"), mention("nyse", "joins from Mums (NYSE: MUM), where"), mention("real", "rivals include MUM Limited and others")])).toEqual(["real"]);
    expect(readableTitle({ title: 'A names MUM in a US filing: "IL-1&beta;"', details: { record: "filing_mention" } })).toBe('A names MUM in a US filing: "IL-1β"');
  });

  it("folds away a footnote or a table row that names the company", () => {
    const passing = (quote: string) => isPaperwork({ source: "sec-mentions", kind: "public_record", materiality: "info", title: `Example Inc. names MUM in a US filing: "${quote}"` });
    expect([passing("13 | MUM Limited, What is mining?, available at https://www.example.com/…"), passing("MUM Limited | ASX:MUM | $ | 1.73 | $ | 581.1"), passing("key suppliers, such as MUM and Other, to support")]).toEqual([true, true, false]);
  });

  it("puts a new warning in a report first", () => {
    const say = (title: string) => readableTitle({ title, details: { form: "10-Q" } });
    expect(say('10-Q wording changed little or as usual from a year earlier (66% of words in both); new this year: "material weakness"')).toBe('Quarterly report (10-Q) now mentions "material weakness", which the one a year earlier did not');
    expect(say('10-K wording changed a lot from a year earlier (31% of words in both); new this year: "going concern"')).toBe(
      'Annual report (10-K) now mentions "going concern", which the one a year earlier did not. It was also reworded far more than usual (31% of words in both)',
    );
    expect(say("10-Q wording changed a lot from a year earlier (31% of words in both); cautious words up from 40 to 60 per 10,000")).toBe("Quarterly report (10-Q) reworded far more than usual (31% of words in both); cautious words up from 40 to 60 per 10,000");
    const same = "10-Q wording changed little or as usual from a year earlier (88% of words in both)";
    expect(say(same)).toBe("Quarterly report (10-Q) worded much like a year earlier (88% of words in both)");
    const event = { source: "sec-edgar-text", kind: "filing", materiality: "info" } as const;
    expect([isPaperwork({ ...event, title: same }), isPaperwork({ ...event, title: `${same}; new this year: "going concern"` })]).toEqual([true, false]);
  });

  it("counts a headline and its copy with one more word once, unless the word changes the news", () => {
    const first = "Example Proposal - Board Rejects Control Without a Premium";
    expect(ids([event("a", first), event("b", "Example Proposal - Board Unanimously Rejects Control without a Premium")])).toEqual(["a"]);
    expect(ids([event("a", first), event("b", `Revised ${first}`), event("c", `${first} 2`)])).toEqual(["a", "b", "c"]);
    // Short headlines are too alike to judge.
    expect(ids([event("a", "Half Year Results"), event("b", "Half Year Results Presentation")])).toEqual(["a", "b"]);
  });

  it("says what a bare insider form is", () => {
    expect(readableTitle({ title: "FORM 4", details: {} })).toBe("Change in an insider's shares, filed in the US (form 4)");
    expect(readableTitle({ title: "Form 3", details: {} })).toBe("A new insider's shares, filed in the US (form 3)");
  });

  it("counts one headline once, with or without the company's name in front", () => {
    expect(ids([event("a", "Class Action"), event("b", "Made-up Mining Limited: Class Action"), event("c", "Update: Class Action")])).toEqual(["a", "c"]);
  });

  it("keeps the same headline on another day or for another company", () => {
    const later = { ...event("b", "Class Action"), occurredOn: plainDate("2026-12-24") };
    const other = { ...event("c", "Class Action"), securities: [{ ...sec, id: "s2" }] };
    expect(ids([event("a", "Class Action"), later, other])).toEqual(["a", "b", "c"]);
  });

  it("shows what a notice says instead of the bare form, and the form when the notice could not be read", () => {
    const url = "https://example.com/n1";
    expect(ids([event("form", "Becoming a substantial holder", FF, url), event("read", "Example Fund holds 5.1% (new substantial holder)", "asx-notices", url)])).toEqual(["read"]);
    expect(ids([event("form", "Change of Director's Interest Notice", FF, url), event("read", "Director's interest notice not read: a field is missing", "asx-notices", url)])).toEqual(["form"]);
  });
});
