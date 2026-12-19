import { describe, expect, it } from "vitest";
import { plainDate } from "@/core/finance";
import { AnnouncementFormError, parseAnnouncementForm } from "./announcement-form";

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const today = plainDate("2026-12-18");
const base = { code: "xyz", publishedDate: "2026-12-17", headline: "Trading update", category: "guidance", sourceDescription: "ASX announcements page" };

describe("parseAnnouncementForm", () => {
  it("reads a typed announcement", () => {
    expect(parseAnnouncementForm(form({ ...base, priceSensitive: "on", url: "https://example.com/a.pdf" }), today)).toEqual({
      code: "XYZ",
      publishedDate: "2026-12-17",
      headline: "Trading update",
      category: "guidance",
      priceSensitive: true,
      sourceDescription: "ASX announcements page",
      url: "https://example.com/a.pdf",
    });
    expect(parseAnnouncementForm(form(base), today)).toMatchObject({ priceSensitive: false, url: null });
  });

  it("explains what is wrong", () => {
    expect(() => parseAnnouncementForm(form({ ...base, publishedDate: "2026-12-19" }), today)).toThrow(/future/);
    expect(() => parseAnnouncementForm(form({ ...base, publishedDate: "2026-02-30" }), today)).toThrow("That date does not exist.");
    expect(() => parseAnnouncementForm(form({ ...base, headline: "" }), today)).toThrow(/headline/);
    expect(() => parseAnnouncementForm(form({ ...base, sourceDescription: "" }), today)).toThrow(/where you read it/);
    expect(() => parseAnnouncementForm(form({ ...base, category: "gossip" }), today)).toThrow(AnnouncementFormError);
  });
});
