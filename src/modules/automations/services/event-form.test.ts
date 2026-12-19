import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { EventFormError, parseEventForm } from "./event-form";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const base = { code: "xyz", occurredOn: "2027-03-01", title: " Quarterly activities report ", category: "periodic_report", sourceDescription: "ASX announcements page" };
const today = plainDate("2027-03-02");

describe("parseEventForm", () => {
  it("normalises the code and headline and reads the price-sensitive box", () => {
    expect(parseEventForm(form({ ...base, priceSensitive: "on" }), today)).toEqual({
      code: "XYZ",
      occurredOn: "2027-03-01",
      title: "Quarterly activities report",
      category: "periodic_report",
      priceSensitive: true,
      sourceDescription: "ASX announcements page",
      url: null,
    });
    expect(parseEventForm(form(base), today).priceSensitive).toBe(false);
  });

  it("explains bad input", () => {
    expect(() => parseEventForm(form({ ...base, occurredOn: "2027-03-03" }), today)).toThrow(/future/);
    expect(() => parseEventForm(form({ ...base, occurredOn: "2027-02-30" }), today)).toThrow(EventFormError);
    expect(() => parseEventForm(form({ ...base, url: "http://example.com" }), today)).toThrow(/https/);
    expect(() => parseEventForm(form({ ...base, sourceDescription: "" }), today)).toThrow(/where you read it/);
  });
});
