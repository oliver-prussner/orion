import { describe, expect, it } from "vitest";
import { companyHref, companyPartHref, parseCompanyPart, partOfHash } from "./company-links";

describe("company links", () => {
  it("opens a section in the part it is in", () => {
    expect(companyHref("abc")).toBe("/research/security/abc");
    expect(companyHref("abc", "scores")).toBe("/research/security/abc?show=scores#scores");
    expect(companyHref("abc", "bear-case")).toBe("/research/security/abc?show=research#bear-case");
    expect(companyPartHref("abc", "notes")).toBe("/research/security/abc?show=notes");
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
