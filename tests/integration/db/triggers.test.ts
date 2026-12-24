import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./test-database";

/**
 * Hand-written triggers are invisible to Drizzle, so regenerating a migration
 * could drop one without anyone noticing (review T7, issue #253). Every
 * trigger listed here must exist after all migrations. Add new triggers to the
 * list; removing one needs a decision record.
 */
const EXPECTED_TRIGGERS = [
  "accounts.accounts_set_updated_at",
  "ai_runs.ai_runs_append_only",
  "alerts.alerts_same_user",
  "alerts.alerts_set_updated_at",
  "audit_log.audit_log_no_truncate",
  "audit_log.audit_log_no_update_delete",
  "automation_runs.automation_runs_same_user",
  "automation_runs.automation_runs_set_updated_at",
  "automations.automations_same_user",
  "automations.automations_set_updated_at",
  "bear_case_claim_links.bear_case_claim_links_guard",
  "bear_cases.bear_cases_guard",
  "bear_cases.bear_cases_set_updated_at",
  "catalyst_events.catalyst_events_set_updated_at",
  "claim_links.claim_links_guard",
  "claims.claims_bear_case_guard",
  "claims.claims_published_guard",
  "claims.claims_set_updated_at",
  "claims.claims_source_same_user",
  "classification_categories.classification_categories_set_updated_at",
  "classification_trees.classification_trees_set_updated_at",
  "classification_weights.classification_weights_set_updated_at",
  "comparables_versions.comparables_versions_immutable",
  "coverage_tiers.coverage_tiers_set_updated_at",
  "comparison_set_members.comparison_set_members_same_user",
  "comparison_set_members.comparison_set_members_set_updated_at",
  "comparison_sets.comparison_sets_set_updated_at",
  "entities.entities_set_updated_at",
  "event_links.event_links_entity_owner",
  "event_links.event_links_permanent",
  "events.events_permanent",
  "exchanges.exchanges_set_updated_at",
  "financial_line_items.financial_line_items_set_updated_at",
  "financial_reports.financial_reports_set_updated_at",
  "fx_rates_daily.fx_rates_daily_set_updated_at",
  "idea_steps.idea_steps_permanent",
  "import_batches.import_batches_same_user",
  "import_batches.import_batches_set_updated_at",
  "inbox_documents.inbox_documents_set_updated_at",
  "inbox_keys.inbox_keys_set_updated_at",
  "investment_decisions.investment_decisions_permanent",
  "investment_decisions.investment_decisions_same_user",
  "investment_policy_versions.investment_policy_versions_permanent",
  "jobs.jobs_set_updated_at",
  "management_promises.management_promises_guard",
  "management_promises.management_promises_set_updated_at",
  "outcomes.outcomes_immutable",
  "outcomes.outcomes_supersedes_same",
  "peer_set_members.peer_set_members_check",
  "peer_set_members.peer_set_members_set_updated_at",
  "peer_sets.peer_sets_set_updated_at",
  "prediction_resolutions.prediction_resolutions_immutable",
  "prediction_resolutions.prediction_resolutions_owner",
  "predictions.predictions_immutable",
  "predictions.predictions_owner",
  "prices_daily.prices_daily_set_updated_at",
  "push_subscriptions.push_subscriptions_set_updated_at",
  "relationships.relationships_set_updated_at",
  "research_checklist_versions.research_checklist_same_user",
  "research_checklist_versions.research_checklist_versions_immutable",
  "research_notes.research_notes_same_user",
  "research_notes.research_notes_set_updated_at",
  "research_reports.research_reports_set_updated_at",
  "research_sections.research_sections_guard",
  "research_sections.research_sections_set_updated_at",
  "research_versions.research_versions_guard",
  "research_versions.research_versions_set_updated_at",
  "retrospectives.retrospectives_immutable",
  "retrospectives.retrospectives_same_user",
  "score_runs.score_runs_permanent",
  "securities.securities_set_updated_at",
  "security_identifiers.security_identifiers_set_updated_at",
  "security_seen.security_seen_set_updated_at",
  "security_sectors.security_sectors_set_updated_at",
  "signal_outlooks.signal_outlooks_immutable",
  "signal_outlooks.signal_outlooks_owner",
  "signal_reviews.signal_reviews_guard",
  "sources.sources_set_updated_at",
  "statement_drafts.statement_drafts_set_updated_at",
  "theses.theses_permanent",
  "theses.theses_same_user",
  "thesis_checks.thesis_checks_permanent",
  "transactions.transactions_same_user",
  "transactions.transactions_set_updated_at",
  "users.users_set_updated_at",
  "valuation_forecasts.valuation_forecasts_immutable",
  "valuation_forecasts.valuation_forecasts_same_user",
  "valuation_versions.valuation_versions_immutable",
  "watchlist_items.watchlist_items_same_user",
  "watchlist_items.watchlist_items_set_updated_at",
  "watchlists.watchlists_set_updated_at",
] as const;

let client: PGlite;

beforeAll(async () => {
  ({ client } = await createTestDatabase());
});

describe("hand-written triggers", () => {
  it("all exist after the migrations", async () => {
    const result = await client.query<{ name: string }>(
      `select c.relname || '.' || t.tgname as name
         from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
        where not t.tgisinternal and n.nspname = 'public'`,
    );
    const present = new Set(result.rows.map((r) => r.name));
    expect(EXPECTED_TRIGGERS.filter((t) => !present.has(t))).toEqual([]);
  });

  it("include the permanent-record guards", () => {
    for (const t of [
      "events.events_permanent",
      "event_links.event_links_permanent",
      "investment_policy_versions.investment_policy_versions_permanent",
      "theses.theses_permanent",
      "thesis_checks.thesis_checks_permanent",
      "audit_log.audit_log_no_update_delete",
    ]) {
      expect(EXPECTED_TRIGGERS).toContain(t);
    }
  });
});
