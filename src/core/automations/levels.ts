import type { AlertRow, AutomationKind } from "@/core/db/repositories/automations";

/**
 * Alert levels (D-041, PRODUCT_SPEC §20 "Alerts"). Act now: pushed to ollie's
 * phone at once, and only a few a week. Review today: the daily digest. For the
 * record: the weekly briefing. Pure rules, so the same alert always gets the
 * same level.
 */
export type AlertLevel = AlertRow["level"];

export const ALERT_LEVELS: readonly AlertLevel[] = ["act_now", "review_today", "for_record"];

export const ALERT_LEVEL_LABELS: Record<AlertLevel, string> = {
  act_now: "Act now",
  review_today: "Review today",
  for_record: "For the record",
};

/** At most this many act-now pushes in any seven days; the rest wait in the digest. */
export const WEEKLY_PUSH_CAP = 3;

/** Event categories that are act-now when material and at a holding (raise, takeover, guidance change). */
const ACT_NOW_EVENT_CATEGORIES: ReadonlySet<string> = new Set(["capital", "takeover", "guidance"]);

export interface AlertLevelInput {
  kind: AutomationKind;
  materiality: AlertRow["materiality"];
  /** Whether the alert's security is held in one of ollie's accounts today. */
  held: boolean;
  /** For event alerts and big news: the event's kind and category. */
  event?: { kind: string; category: string } | null;
  /** For risk-signal alerts (#251): which signal fired. */
  signal?: string | null;
}

export function alertLevel(input: AlertLevelInput): AlertLevel {
  switch (input.kind) {
    case "thesis_broken":
      // A kill criterion broke: always act now.
      return "act_now";
    case "margin_of_safety":
      // The price reached the margin of safety on a valued company (the entry range).
      return input.materiality === "material" ? "act_now" : "review_today";
    case "events":
      if (input.event?.kind === "macro_release") return "for_record";
      if (input.materiality !== "material") return "for_record";
      if (input.held && input.event && ACT_NOW_EVENT_CATEGORIES.has(input.event.category)) return "act_now";
      return "review_today";
    case "price_threshold":
    case "price_move":
    case "catalyst_reminder":
      return input.materiality === "info" ? "for_record" : "review_today";
    case "bias_review":
      return "review_today";
    case "risk_signals":
      // A good company reached a good price: the "buy candidate" case of PRODUCT_SPEC §20.
      if (input.signal === "new_pick") return "act_now";
      // A raise, takeover or guidance change at a holding (D-041, D-189).
      if (input.signal === "big_news" && input.held && input.event && ACT_NOW_EVENT_CATEGORIES.has(input.event.category)) return "act_now";
      // A small rise in shorts or a small move in the share count is for the record; every other signal asks for a look today.
      return (input.signal === "shorts_rising" || input.signal === "share_count") && input.materiality !== "material" ? "for_record" : "review_today";
    case "portfolio_summary":
      return "for_record";
  }
}

/**
 * The new alerts to push now: act-now alerts only, in the order raised, up to
 * the room left under the weekly cap after `pushedThisWeek` earlier pushes.
 */
export function alertsToPush<T extends Pick<AlertRow, "level">>(alerts: readonly T[], pushedThisWeek: number, cap: number = WEEKLY_PUSH_CAP): T[] {
  const room = Math.max(0, cap - pushedThisWeek);
  return alerts.filter((a) => a.level === "act_now").slice(0, room);
}
