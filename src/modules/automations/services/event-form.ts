import { z } from "zod";
import { EVENT_CATEGORIES, type EventCategory } from "@/core/db/repositories/events";
import { plainDate, type PlainDate } from "@/core/finance";

/** Turns the "Record an announcement" form into a validated event (CLAUDE.md §5). The ASX code is resolved by the caller. */

export class EventFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EventFormError";
  }
}

const Form = z.object({
  code: z
    .string({ message: "Enter the ASX code." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,6}$/, "ASX codes are 1 to 6 letters or digits."),
  occurredOn: z.string({ message: "Enter the release date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD."),
  title: z.string({ message: "Enter the headline." }).trim().min(1, "Enter the headline.").max(300, "Use at most 300 characters for the headline."),
  category: z.enum(EVENT_CATEGORIES, { message: "Choose what the announcement is about." }),
  sourceDescription: z.string({ message: "Say where you read it." }).trim().min(1, "Say where you read it.").max(500, "Use at most 500 characters for the source."),
  url: z.url({ message: "Enter a full https:// link, or leave it empty." }).startsWith("https://", "The link must start with https://.").max(1000).optional(),
});

export interface ParsedEventForm {
  readonly code: string;
  readonly occurredOn: PlainDate;
  readonly title: string;
  readonly category: EventCategory;
  readonly priceSensitive: boolean;
  readonly sourceDescription: string;
  readonly url: string | null;
}

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
};

export function parseEventForm(form: FormData, today: PlainDate): ParsedEventForm {
  const parsed = Form.safeParse({
    code: text(form, "code"),
    occurredOn: text(form, "occurredOn"),
    title: text(form, "title"),
    category: text(form, "category"),
    sourceDescription: text(form, "sourceDescription"),
    url: text(form, "url"),
  });
  if (!parsed.success) throw new EventFormError(parsed.error.issues[0]?.message ?? "Check the form.");
  let occurredOn: PlainDate;
  try {
    occurredOn = plainDate(parsed.data.occurredOn);
  } catch {
    throw new EventFormError("That date does not exist.");
  }
  if (occurredOn > today) throw new EventFormError("An announcement cannot be released in the future. Use the catalyst calendar for coming dates.");
  const d = parsed.data;
  return { code: d.code, occurredOn, title: d.title, category: d.category, priceSensitive: form.get("priceSensitive") === "on", sourceDescription: d.sourceDescription, url: d.url ?? null };
}
