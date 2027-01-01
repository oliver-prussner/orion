import { z } from "zod";
import { CONVERTIBLE_CURRENCIES } from "@/core/finance";

/** Time zones offered first in the picker: Australia's, then the markets ollie follows. */
export const SUGGESTED_TIME_ZONES = [
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Brisbane",
  "Australia/Adelaide",
  "Australia/Darwin",
  "Australia/Perth",
  "Australia/Hobart",
  "Pacific/Auckland",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Tokyo",
  "Europe/London",
  "America/New_York",
  "UTC",
] as const;

/** True when the runtime knows the IANA time zone name (e.g. "Australia/Sydney"). */
export function isTimeZone(name: string): boolean {
  if (!name || name.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-AU", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Every time zone the runtime supports, with the suggested ones first and no repeats. */
export function timeZoneOptions(): string[] {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  const suggested: string[] = [...SUGGESTED_TIME_ZONES];
  return [...suggested, ...all.filter((tz) => !suggested.includes(tz))];
}

export const currencyOptions: readonly string[] = CONVERTIBLE_CURRENCIES;

/** Form input for the preferences section. Blank display name means "none". */
export const PreferencesInput = z.object({
  displayName: z
    .string()
    .trim()
    .max(80, "Use at most 80 characters for your name.")
    .transform((v) => (v === "" ? null : v)),
  reportingCurrency: z.string().refine((c) => currencyOptions.includes(c), "Choose a currency from the list."),
  timeZone: z.string().trim().refine(isTimeZone, "Choose a time zone from the list."),
});

export type PreferencesInput = z.infer<typeof PreferencesInput>;

const FIELD_LABELS: Record<keyof PreferencesInput, string> = {
  displayName: "name",
  reportingCurrency: "reporting currency",
  timeZone: "time zone",
};

/** Plain-language confirmation such as "Saved your reporting currency and time zone." */
export function savedMessage(changed: readonly (keyof PreferencesInput)[]): string {
  if (changed.length === 0) return "Nothing changed.";
  const names = changed.map((k) => FIELD_LABELS[k]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `Saved your ${list}.`;
}
