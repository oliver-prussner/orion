/** Plain names for the record types the audit log holds. Unknown types are shown as written. */
const ENTITY_LABELS: Record<string, string> = {
  users: "Profile",
  accounts: "Account",
  transactions: "Transaction",
  import_batches: "Import",
  securities: "Security",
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
  thesis_drafts: "Thesis proposal",
  news_checks: "News check",
  theses: "Thesis",
  score_runs: "Score",
  valuation_versions: "Valuation",
  financial_reports: "Company accounts",
  relationships: "Company link",
  security_seen: "Last visit to a company page",
  connector_grants: "Claude connector approval",
};

/** Records only the Orion connector creates: Claude proposes them, ollie decides on them (D-035). */
const CONNECTOR_DRAFTS = new Set(["statement_drafts", "score_drafts", "valuation_drafts", "link_drafts", "thesis_drafts", "news_checks"]);

const ACTION_LABELS: Record<string, string> = {
  create: "Created",
  update: "Changed",
  delete: "Deleted",
  automation_run: "Automation run",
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

/** A value from a JSON snapshot as short display text. */
function display(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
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
    const was = display(b[field]);
    const now = display(a[field]);
    if (was !== now) changes.push({ field, before: was, after: now });
  }
  return changes;
}

/** "Page 2 of 5" style query values, clamped to whole numbers of at least 1. */
export function parsePage(value: string | undefined): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}
