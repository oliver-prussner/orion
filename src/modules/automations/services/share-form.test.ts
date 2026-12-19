import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { parseShareForm, sharePrefill, ShareFormError } from "./share-form";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe("sharePrefill", () => {
  it("uses the shared url, or the first https link in the text", () => {
    expect(sharePrefill({ title: "Article", url: "https://example.com/a" })).toEqual({ title: "Article", url: "https://example.com/a" });
    expect(sharePrefill({ text: "Big news for XYZ https://example.com/b via app" })).toEqual({ title: "Big news for XYZ  via app", url: "https://example.com/b" });
    expect(sharePrefill({ url: "http://insecure.example.com" })).toEqual({ title: "", url: "" });
  });
});

describe("parseShareForm", () => {
  const base = { exchange: "ASX", code: "xyz", title: "Big news", url: "https://news.example.com/x", occurredOn: "2027-01-05" };
  const today = plainDate("2027-01-05");

  it("names the site the link came from as the source", () => {
    expect(parseShareForm(form({ ...base, note: "worth a read", material: "on" }), today)).toEqual({
      exchange: "ASX",
      code: "XYZ",
      title: "Big news",
      url: "https://news.example.com/x",
      occurredOn: "2027-01-05",
      material: true,
      sourceDescription: "Shared link (news.example.com): worth a read",
    });
  });

  it("explains bad input", () => {
    expect(() => parseShareForm(form({ ...base, url: "http://x.example.com" }), today)).toThrow(/https/);
    expect(() => parseShareForm(form({ ...base, occurredOn: "2027-01-06" }), today)).toThrow(/future/);
    expect(() => parseShareForm(form({ ...base, code: "" }), today)).toThrow(ShareFormError);
  });
});
