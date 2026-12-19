import { z } from "zod";
import { plainDate, type PlainDate } from "@/core/finance";
import { CATALYST_KINDS, type CatalystKind } from "@/core/db/repositories/catalysts";

/** Turns the "Add a date" form into a validated catalyst event (CLAUDE.md §5). The ASX code is resolved by the caller. */

export class CatalystFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalystFormError";
  }
}

const Form = z.object({
  code: z
    .string({ message: "Enter the ASX code." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{1,6}$/, "ASX codes are 1 to 6 letters or digits."),
  kind: z.enum(CATALYST_KINDS, { message: "Choose the kind of event." }),
  eventDate: z.string({ message: "Enter the date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD."),
  confirmed: z.enum(["confirmed", "expected"], { message: "Say whether the date is confirmed." }),
  title: z.string({ message: "Give the event a title." }).trim().min(1, "Give the event a title.").max(200, "Use at most 200 characters for the title."),
  sourceDescription: z.string({ message: "Say where the date comes from." }).trim().min(1, "Say where the date comes from.").max(500, "Use at most 500 characters for the source."),
  sourceUrl: z.url({ message: "Enter a full https:// link, or leave it empty." }).startsWith("https://", "The link must start with https://.").max(1000).optional(),
});

export interface ParsedCatalystForm {
  readonly code: string;
  readonly kind: CatalystKind;
  readonly eventDate: PlainDate;
  readonly confirmed: boolean;
  readonly title: string;
  readonly sourceDescription: string;
  readonly sourceUrl: string | null;
}

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
};

export function parseCatalystForm(form: FormData): ParsedCatalystForm {
  const parsed = Form.safeParse({
    code: text(form, "code"),
    kind: text(form, "kind"),
    eventDate: text(form, "eventDate"),
    confirmed: text(form, "confirmed"),
    title: text(form, "title"),
    sourceDescription: text(form, "sourceDescription"),
    sourceUrl: text(form, "sourceUrl"),
  });
  if (!parsed.success) throw new CatalystFormError(parsed.error.issues[0]?.message ?? "Check the form.");
  let eventDate: PlainDate;
  try {
    eventDate = plainDate(parsed.data.eventDate);
  } catch {
    throw new CatalystFormError("That date does not exist.");
  }
  const d = parsed.data;
  return { code: d.code, kind: d.kind, eventDate, confirmed: d.confirmed === "confirmed", title: d.title, sourceDescription: d.sourceDescription, sourceUrl: d.sourceUrl ?? null };
}
