import { z } from "zod";
import { plainDate, type PlainDate } from "@/core/finance";
import { ANNOUNCEMENT_CATEGORIES, type AnnouncementCategory } from "@/core/db/repositories/announcements";

/** Turns the "Record an announcement" form into a validated entry (CLAUDE.md §5). The ASX code is resolved by the caller. */

export class AnnouncementFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AnnouncementFormError";
  }
}

const Form = z.object({
  code: z
    .string({ message: "Enter the ASX code." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,6}$/, "ASX codes are 1 to 6 letters or digits."),
  publishedDate: z.string({ message: "Enter the release date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD."),
  headline: z.string({ message: "Enter the headline." }).trim().min(1, "Enter the headline.").max(300, "Use at most 300 characters for the headline."),
  category: z.enum(ANNOUNCEMENT_CATEGORIES, { message: "Choose what the announcement is about." }),
  sourceDescription: z.string({ message: "Say where you read it." }).trim().min(1, "Say where you read it.").max(500, "Use at most 500 characters for the source."),
  url: z.url({ message: "Enter a full https:// link, or leave it empty." }).startsWith("https://", "The link must start with https://.").max(1000).optional(),
});

export interface ParsedAnnouncementForm {
  readonly code: string;
  readonly publishedDate: PlainDate;
  readonly headline: string;
  readonly category: AnnouncementCategory;
  readonly priceSensitive: boolean;
  readonly sourceDescription: string;
  readonly url: string | null;
}

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
};

export function parseAnnouncementForm(form: FormData, today: PlainDate): ParsedAnnouncementForm {
  const parsed = Form.safeParse({
    code: text(form, "code"),
    publishedDate: text(form, "publishedDate"),
    headline: text(form, "headline"),
    category: text(form, "category"),
    sourceDescription: text(form, "sourceDescription"),
    url: text(form, "url"),
  });
  if (!parsed.success) throw new AnnouncementFormError(parsed.error.issues[0]?.message ?? "Check the form.");
  let publishedDate: PlainDate;
  try {
    publishedDate = plainDate(parsed.data.publishedDate);
  } catch {
    throw new AnnouncementFormError("That date does not exist.");
  }
  if (publishedDate > today) throw new AnnouncementFormError("An announcement cannot be released in the future. Use the catalyst calendar for coming dates.");
  const d = parsed.data;
  return { code: d.code, publishedDate, headline: d.headline, category: d.category, priceSensitive: form.get("priceSensitive") === "on", sourceDescription: d.sourceDescription, url: d.url ?? null };
}
