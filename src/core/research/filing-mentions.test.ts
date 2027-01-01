import { describe, expect, it } from "vitest";
import { filerName, isOwnFiling, isReadableDocument, mentionIn, spokenName } from "./filing-mentions";

describe("spokenName", () => {
  it("is the name others would use", () => {
    expect(spokenName("Example Hardie Industries PLC")).toBe("Example Hardie");
    expect(spokenName("STEP TWO CLOTHING LIMITED")).toBe("Step Two Clothing");
    expect(spokenName("Sample Group Ltd")).toBe("Sample Group");
    expect(spokenName("The Quokka Company, Inc.")).toBe("Quokka");
    expect(spokenName("AB Ltd")).toBeNull();
  });
});

describe("mentionIn", () => {
  it("quotes the words around a real mention", () => {
    expect(mentionIn("We signed a supply agreement with Quokka in May.", "Quokka")).toBe("We signed a supply agreement with Quokka in May.");
    const long = `${"word ".repeat(60)}our largest customer, Quokka Limited, ${"cut its orders ".repeat(20)}`;
    const quote = mentionIn(long, "Quokka")!;
    expect(quote).toContain("our largest customer, Quokka Limited, cut");
    expect(quote.startsWith("…word")).toBe(true);
    expect(quote.length).toBeLessThan(230);
  });
  it("passes over words that only look like the name", () => {
    expect(mentionIn("a quokka is an animal", "Quokka")).toBeNull();
    expect(mentionIn("the Rottnest Quokka Fund", "Quokka")).toBeNull();
    expect(mentionIn("drilled Quokka 5 to depth", "Quokka")).toBeNull();
    expect(mentionIn("Step Two: complete the form", "Step Two")).toBeNull();
    expect(mentionIn("in step two we", "Step Two")).toBeNull();
    expect(mentionIn("our QUOKKA implant is not approved", "Quokka")).toBeNull();
    expect(mentionIn("we host with NEXTQK in Perth", "NEXTQK")).not.toBeNull();
    expect(mentionIn("non-Quokka sales", "Quokka")).toBeNull();
    // A later, real mention on the same line still counts.
    expect(mentionIn("a quokka, and the company Quokka too", "Quokka")).not.toBeNull();
  });
});

describe("a name of a few capitals", () => {
  it("counts only with its legal ending or its ASX code", () => {
    expect(mentionIn("the Quokka Safety Law (“QSL”), which applies", "QSL")).toBeNull();
    expect(mentionIn("joins from Quality Shoes (NYSE: QSL), where", "QSL")).toBeNull();
    expect(mentionIn("we must comply with the QSL in China", "QSL")).toBeNull();
    expect(mentionIn("rivals include QSL Limited, or QSL, and others", "QSL")).toBe("rivals include QSL Limited, or QSL, and others");
    expect(mentionIn("our partner (ASX: QSL) said", "QSL")).toBe("our partner (ASX: QSL) said");
  });
  it("passes over another exchange's code for a longer name too", () => {
    expect(mentionIn("joins from Quality Hosts (NASDAQ: NEXTQK), where", "NEXTQK")).toBeNull();
    expect(mentionIn("we host with NEXTQK in Perth", "NEXTQK")).not.toBeNull();
  });
});

describe("whose filing it is", () => {
  it("knows the company's own filings by name or US ticker", () => {
    const company = { name: "Quokka Industries Ltd", ticker: "QKA", us: false };
    expect(filerName("QUOKKA HOLDINGS, INC.  (QKH, QKH-PA)  (CIK 0001234567)")).toBe("Quokka Holdings, Inc.");
    expect(isOwnFiling("QUOKKA INDUSTRIES LTD (CIK 0001234567)", company)).toBe(true);
    expect(isOwnFiling("OTHER CO (QKA) (CIK 0001234567)", company)).toBe(false);
    expect(isOwnFiling("OTHER CO (QKB, QKA) (CIK 0001234567)", { ...company, us: true })).toBe(true);
  });
  it("reads the filing and its press releases, not contracts", () => {
    expect([isReadableDocument("8-K", "8-K"), isReadableDocument("8-K", "EX-99.1"), isReadableDocument("8-K", "EX-4.2"), isReadableDocument("8-K", null)]).toEqual([true, true, false, false]);
  });
});
