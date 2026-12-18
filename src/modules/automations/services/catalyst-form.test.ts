import { describe, expect, it } from "vitest";
import { CatalystFormError, parseCatalystForm } from "./catalyst-form";

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const base = { code: "xyz", kind: "results", eventDate: "2027-02-18", confirmed: "confirmed", title: "Half-year results", sourceDescription: "Company announcement" };

describe("parseCatalystForm", () => {
  it("reads a confirmed event with an optional link", () => {
    expect(parseCatalystForm(form({ ...base, sourceUrl: "https://example.com/a" }))).toEqual({
      code: "XYZ",
      kind: "results",
      eventDate: "2027-02-18",
      confirmed: true,
      title: "Half-year results",
      sourceDescription: "Company announcement",
      sourceUrl: "https://example.com/a",
    });
    expect(parseCatalystForm(form({ ...base, confirmed: "expected", sourceUrl: "" }))).toMatchObject({ confirmed: false, sourceUrl: null });
  });

  it("explains what is wrong", () => {
    expect(() => parseCatalystForm(form({ ...base, eventDate: "2027-02-30" }))).toThrow("That date does not exist.");
    expect(() => parseCatalystForm(form({ ...base, sourceDescription: " " }))).toThrow(/where the date comes from/);
    expect(() => parseCatalystForm(form({ ...base, sourceUrl: "http://example.com" }))).toThrow(/https/);
    expect(() => parseCatalystForm(form({ ...base, code: "TOO-LONG" }))).toThrow(CatalystFormError);
    expect(() => parseCatalystForm(form({ ...base, kind: "rumour" }))).toThrow(/kind of event/);
  });
});
