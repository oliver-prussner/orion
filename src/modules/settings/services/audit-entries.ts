import { dateInTimeZone, toDecimal } from "@/core/finance";
import { fullDate } from "@/lib/ui/dates";

/** Plain names for the record types the audit log holds. Unknown types are shown as written. */
const ENTITY_LABELS: Record<string, string> = {
  users: "Profile",
  accounts: "Account",
  transactions: "Transaction",
  import_batches: "Import",
  securities: "Company",
  security_sectors: "Sector",
  claim_checks: "Claim check",
  claim_reviews: "Claim check",
  claim_outcomes: "Forecast result",
  predictions: "Forecast",
  thesis_checks: "Check on your reasons",
  management_promises: "Management promise",
  cash_flow_reports: "Quarterly cash report",
  comparables_versions: "Similar companies",
  coverage_tiers: "How closely a company is followed",
  entities: "Linked company or person",
  watchlists: "Watchlist",
  watchlist_items: "Watchlist item",
  research_reports: "Research report",
  research_versions: "Research version",
  sources: "Source",
  claims: "Claim",
  statement_drafts: "Accounts draft",
  score_drafts: "Score proposal",
  valuation_drafts: "Valuation draft",
  link_drafts: "Link proposal",
  thesis_drafts: "Proposed reasons",
  news_checks: "News check",
  set_aside_drafts: "Dismissed drafts",
  first_looks: "Claude's first looks",
  research_leads: "Research pipeline companies",
  research_runs: "Research session",
  theses: "Your reasons",
  score_runs: "Score",
  valuation_versions: "Valuation",
  financial_reports: "Company accounts",
  relationships: "Company link",
  security_seen: "Last visit to a company page",
  connector_grants: "Claude connector approval",
  alerts: "Alert",
  automations: "Alert rule",
  automation_runs: "Alert check",
  events: "News item",
  catalyst_events: "Date",
  push_subscriptions: "Phone for alerts",
  inbox_keys: "Gmail key",
  inbox_documents: "Contract note",
  inbox_emails: "Gmail email",
  research_notes: "Note",
  bear_cases: "Case against",
  bear_case_debates: "Debate",
  investment_decisions: "Decision",
  investment_policy_versions: "Your rules",
  outcomes: "Outcome",
  retrospectives: "Look back",
  pick_records: "Orion's pick",
  idea_cards: "Idea",
  idea_steps: "Idea step",
  peer_sets: "Peer group",
  comparison_sets: "Comparison",
};

/** Records only the Orion connector creates: Claude proposes them, ollie decides on them (D-035). */
const CONNECTOR_DRAFTS = new Set(["statement_drafts", "score_drafts", "valuation_drafts", "link_drafts", "thesis_drafts", "news_checks"]);

const ACTION_LABELS: Record<string, string> = {
  create: "Created",
  update: "Changed",
  delete: "Deleted",
  automation_run: "Ran",
};

const ACTOR_LABELS: Record<string, string> = { user: "You", system: "Orion", automation: "Automation" };

export function entityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] ?? entityType.replaceAll("_", " ");
}

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

/**
 * Who made the change. The connector acts with ollie's sign-in, so the log
 * stores "user" for a draft Claude saved; creating one is still Claude's work,
 * while using or discarding it is ollie's.
 */
export function actorLabel(actor: string, entry?: { action: string; entityType: string }): string {
  if (actor === "user" && entry?.action === "create" && CONNECTOR_DRAFTS.has(entry.entityType)) return "Claude, through your connector";
  return ACTOR_LABELS[actor] ?? actor;
}

export interface FieldChange {
  field: string;
  before: string | null;
  after: string | null;
}

/** A stored field's name as words: "displayName" and "display_name" -> "Display name". */
export function fieldName(field: string): string {
  const words = field.replaceAll("_", " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;

/** One of Orion's own record ids, which say nothing to the reader. */
const isRecordId = (value: unknown) => typeof value === "string" && value.replace(UUID, "") === "" && value !== "";

/** Stored code words that ollie knows by another name. */
const VALUE_WORDS: Record<string, string> = { published: "accepted", dcf: "Cash flows", risked_nav: "Explorer" };

/** Dates in words, code words as words, and long working decimals cut to four places. */
function plainValue(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(value)) return fullDate(value.includes("T") ? dateInTimeZone(new Date(value), "Australia/Sydney") : value);
  if (Object.hasOwn(VALUE_WORDS, value)) return VALUE_WORDS[value]!;
  if (/^[a-z]+(_[a-z]+)+$/.test(value)) return value.replaceAll("_", " ");
  if (/^-?\d+\.\d{5,}$/.test(value)) return toDecimal(value).toDecimalPlaces(4).toString();
  return value;
}

/** What an entry was part of: "publish" is what ollie knows as accepting, and record ids are left out. */
export function contextText(context: string | null): string {
  if (!context || context === "connector") return "";
  if (context === "publish") return "accepted";
  return context.replace(UUID, "").replace(/\s+/g, " ").trim();
}

/** A value from a JSON snapshot as short display text. */
function display(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? "item" : "items"}`;
  const text = typeof value === "string" ? plainValue(value) : typeof value === "object" ? JSON.stringify(value) : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Housekeeping columns that change on every write and say nothing to the reader. */
const IGNORED_FIELDS = new Set(["updatedAt", "updated_at"]);

/**
 * The fields an entry records, with their values before and after. For an
 * update only fields whose value differs are listed; a create lists the new
 * values and a delete the old ones. Order follows the snapshot.
 */
export function fieldChanges(before: unknown, after: unknown): FieldChange[] {
  const b = asRecord(before);
  const a = asRecord(after);
  const fields = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((f) => !IGNORED_FIELDS.has(f));
  const changes: FieldChange[] = [];
  for (const field of fields) {
    if (JSON.stringify(b[field] ?? null) === JSON.stringify(a[field] ?? null)) continue;
    if ([b[field], a[field]].every((v) => v === null || v === undefined || isRecordId(v))) continue;
    const was = display(b[field]);
    const now = was !== null && was === display(a[field]) ? `${was} (changed)` : display(a[field]);
    changes.push({ field, before: was, after: now });
  }
  return changes;
}

/** "Page 2 of 5" style query values, clamped to whole numbers of at least 1. */
export function parsePage(value: string | undefined): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}
