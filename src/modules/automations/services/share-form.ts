import { z } from "zod";
import { plainDate, type PlainDate } from "@/core/finance";

/**
 * A link shared into Orion from another app (PWA share target, issue #199).
 * Browsers send title, text and url; many apps put the link inside text.
 */

export interface SharedPrefill {
  readonly title: string;
  readonly url: string;
}

const URL_IN_TEXT = /https:\/\/[^\s<>"']+/;

/** What to prefill the share form with: the shared title (or text without the link) and the first https link. */
export function sharePrefill(params: { title?: string; text?: string; url?: string }): SharedPrefill {
  const text = params.text?.trim() ?? "";
  const url = params.url?.trim().startsWith("https://") ? params.url.trim() : (text.match(URL_IN_TEXT)?.[0] ?? "");
  const textWithoutLink = text.replace(URL_IN_TEXT, "").trim();
  const title = (params.title?.trim() || textWithoutLink).slice(0, 300);
  return { title, url };
}

export const SHARE_EXCHANGES = ["ASX", "NASDAQ", "NYSE"] as const;

const Form = z.object({
  exchange: z.enum(SHARE_EXCHANGES, { message: "Choose the exchange." }),
  code: z
    .string({ message: "Enter the code." })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9.]{1,8}$/, "Codes are 1 to 8 letters or digits."),
  title: z.string({ message: "Enter a headline." }).trim().min(1, "Enter a headline.").max(300, "Use at most 300 characters for the headline."),
  url: z.url({ message: "Enter the full https:// link." }).startsWith("https://", "The link must start with https://.").max(1000),
  occurredOn: z.string({ message: "Enter the date." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD."),
  note: z.string().trim().max(500, "Keep the note to 500 characters.").optional(),
});

export interface ParsedShare {
  readonly exchange: (typeof SHARE_EXCHANGES)[number];
  readonly code: string;
  readonly title: string;
  readonly url: string;
  readonly occurredOn: PlainDate;
  readonly material: boolean;
  readonly sourceDescription: string;
}

export class ShareFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShareFormError";
  }
}

export function parseShareForm(form: FormData, today: PlainDate): ParsedShare {
  const get = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" && v.trim() !== "" ? v : undefined;
  };
  const parsed = Form.safeParse({ exchange: get("exchange"), code: get("code"), title: get("title"), url: get("url"), occurredOn: get("occurredOn"), note: get("note") });
  if (!parsed.success) throw new ShareFormError(parsed.error.issues[0]?.message ?? "Check the form.");
  let occurredOn: PlainDate;
  try {
    occurredOn = plainDate(parsed.data.occurredOn);
  } catch {
    throw new ShareFormError("That date does not exist.");
  }
  if (occurredOn > today) throw new ShareFormError("The date cannot be in the future.");
  const d = parsed.data;
  const host = new URL(d.url).hostname;
  return {
    exchange: d.exchange,
    code: d.code,
    title: d.title,
    url: d.url,
    occurredOn,
    material: form.get("material") === "on",
    sourceDescription: `Shared link (${host})${d.note ? `: ${d.note}` : ""}`.slice(0, 500),
  };
}
