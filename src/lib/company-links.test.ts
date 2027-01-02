import { describe, expect, it } from "vitest";
import { companyHref, companyPartHref, fitHref, parseCompanyPart, partOfHash } from "./company-links";

describe("company links", () => {
  it("opens a section in the part it is in", () => {
    expect(companyHref("abc")).toBe("/research/security/abc");
    expect(companyHref("abc", "scores")).toBe("/research/security/abc?show=scores#scores");
    expect(companyHref("abc", "bear-case")).toBe("/research/security/abc?show=research#bear-case");
    expect(companyPartHref("abc", "notes")).toBe("/research/security/abc?show=notes");
  });

  it("fills in the company on What if I buy this, where that page takes its exchange", () => {
    expect(fitHref("ASX", "ABC")).toBe("/portfolio/fit?code=ABC&exchange=ASX");
    expect(fitHref("NYSE", "A.B", "2000")).toBe("/portfolio/fit?code=A.B&exchange=NYSE&amount=2000");
    expect([fitHref("LSE", "ABC"), fitHref(null, "ABC")]).toEqual([null, null]);
  });

  it("falls back to the overview for an unknown part", () => {
    expect(parseCompanyPart("scores")).toBe("scores");
    expect(parseCompanyPart(["value", "x"])).toBe("value");
    expect(parseCompanyPart("nope")).toBe("overview");
    expect(parseCompanyPart(undefined)).toBe("overview");
  });

  it("finds the part of an old address", () => {
    expect(partOfHash("#thesis")).toBe("notes");
    expect(partOfHash("#toString")).toBeNull();
    expect(partOfHash("")).toBeNull();
  });
});
