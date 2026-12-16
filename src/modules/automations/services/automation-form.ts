import { z } from "zod";
import { AutomationConfigError, validateConfig } from "@/core/automations";
import type { AutomationInput } from "@/core/db/repositories/automations";

/**
 * Turns the "New automation" form into a validated automation (CLAUDE.md §5:
 * validate input at the boundary). The security is given as an ASX code and
 * resolved by the caller; everything else is checked here.
 */

export class AutomationFormError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutomationFormError";
  }
}

const Base = z.object({
  name: z.string({ message: "Give the automation a name." }).trim().min(1, "Give the automation a name.").max(80, "Use at most 80 characters for the name."),
  kind: z.enum(["price_threshold", "price_move", "margin_of_safety"], { message: "Choose what to watch for." }),
  target: z.enum(["security", "watchlist"], { message: "Choose a security or a watchlist." }),
  code: z.string().trim().toUpperCase().optional(),
  watchlistId: z.string().optional(),
  schedule: z.enum(["daily", "weekdays", "weekly"], { message: "Choose when it runs." }),
  weekday: z.coerce.number().int().min(1).max(7).optional(),
  minMateriality: z.enum(["info", "notable", "material"], { message: "Choose which alerts to raise." }),
});

export interface ParsedAutomationForm {
  input: Omit<AutomationInput, "securityId">;
  /** ASX code to resolve when the target is a single security. */
  code: string | null;
}

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
};

export function parseAutomationForm(form: FormData): ParsedAutomationForm {
  const base = Base.safeParse({
    name: text(form, "name"),
    kind: text(form, "kind"),
    target: text(form, "target"),
    code: text(form, "code"),
    watchlistId: text(form, "watchlistId"),
    schedule: text(form, "schedule"),
    weekday: text(form, "weekday"),
    minMateriality: text(form, "minMateriality"),
  });
  if (!base.success) throw new AutomationFormError(base.error.issues[0]?.message ?? "Check the form.");
  const b = base.data;

  if (b.target === "security" && !b.code) throw new AutomationFormError("Enter the ASX code to watch.");
  if (b.target === "security" && !/^[A-Z0-9]{1,6}$/.test(b.code!)) throw new AutomationFormError("ASX codes are 1 to 6 letters or digits.");
  if (b.target === "watchlist" && !b.watchlistId) throw new AutomationFormError("Choose a watchlist.");
  if (b.schedule === "weekly" && !b.weekday) throw new AutomationFormError("Choose the day for a weekly automation.");

  const raw =
    b.kind === "price_threshold"
      ? { direction: text(form, "direction"), level: text(form, "level"), currency: "AUD" }
      : b.kind === "price_move"
        ? { thresholdPercent: text(form, "thresholdPercent"), lookbackDays: text(form, "lookbackDays") }
        : { minMarginPercent: text(form, "minMarginPercent") };
  let config: Record<string, unknown>;
  try {
    config = validateConfig(b.kind, raw);
  } catch (error) {
    if (error instanceof AutomationConfigError) throw new AutomationFormError(error.message);
    throw error;
  }

  return {
    code: b.target === "security" ? b.code! : null,
    input: {
      name: b.name,
      kind: b.kind,
      watchlistId: b.target === "watchlist" ? b.watchlistId! : null,
      accountId: null,
      config,
      schedule: b.schedule,
      weekday: b.schedule === "weekly" ? b.weekday! : null,
      minMateriality: b.minMateriality,
    },
  };
}
