import { z } from "zod";

/**
 * Dashboard layout (roadmap C8, issue #105): which widgets show and in what
 * order, stored per user (`users.dashboard_layout`). "Needs attention" is
 * always first and cannot be hidden, so problems are never out of sight.
 */

export const DASHBOARD_WIDGETS = [
  { id: "portfolio", label: "Portfolio" },
  { id: "opportunities", label: "Top opportunities" },
  { id: "watchlist-moves", label: "Watchlist moves" },
  { id: "research", label: "Research" },
  { id: "valuation-gaps", label: "Valuation gaps" },
  { id: "portfolio-rules", label: "Portfolio rules" },
  { id: "coming-up", label: "Coming up" },
] as const;

export type WidgetId = (typeof DASHBOARD_WIDGETS)[number]["id"];
export interface WidgetSetting {
  id: WidgetId;
  visible: boolean;
}

const WIDGET_IDS = DASHBOARD_WIDGETS.map((w) => w.id) as [WidgetId, ...WidgetId[]];
export const WidgetIdSchema = z.enum(WIDGET_IDS);

export const DEFAULT_LAYOUT: readonly WidgetSetting[] = DASHBOARD_WIDGETS.map((w) => ({ id: w.id, visible: true }));

const StoredEntry = z.object({ id: z.string(), visible: z.boolean() });

/**
 * The layout to show from what is stored: unknown or repeated widgets are
 * dropped, and widgets added since it was saved appear at the end, shown.
 * Anything unreadable falls back to the default.
 */
export function readLayout(stored: unknown): WidgetSetting[] {
  const parsed = z.array(StoredEntry).safeParse(stored);
  if (!parsed.success) return [...DEFAULT_LAYOUT];
  const layout: WidgetSetting[] = [];
  for (const entry of parsed.data) {
    const id = WidgetIdSchema.safeParse(entry.id);
    if (id.success && !layout.some((w) => w.id === id.data)) layout.push({ id: id.data, visible: entry.visible });
  }
  for (const w of DEFAULT_LAYOUT) if (!layout.some((l) => l.id === w.id)) layout.push({ ...w });
  return layout;
}

export type LayoutChange = { op: "up" | "down" | "hide" | "show"; id: WidgetId } | { op: "reset" };

/** Applies one change; moving past either end leaves the layout as it is. */
export function changeLayout(layout: readonly WidgetSetting[], change: LayoutChange): WidgetSetting[] {
  if (change.op === "reset") return [...DEFAULT_LAYOUT];
  const next = layout.map((w) => ({ ...w }));
  const i = next.findIndex((w) => w.id === change.id);
  if (i < 0) return next;
  if (change.op === "hide" || change.op === "show") {
    next[i]!.visible = change.op === "show";
    return next;
  }
  const j = change.op === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= next.length) return next;
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

export function isDefaultLayout(layout: readonly WidgetSetting[]): boolean {
  return layout.length === DEFAULT_LAYOUT.length && layout.every((w, i) => w.id === DEFAULT_LAYOUT[i]!.id && w.visible);
}
