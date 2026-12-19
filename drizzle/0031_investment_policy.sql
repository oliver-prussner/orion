CREATE TABLE "investment_policy_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"goals" text NOT NULL,
	"horizon_years" integer,
	"max_position_percent" numeric,
	"max_sector_percent" numeric,
	"max_speculative_percent" numeric,
	"required_return_percent" numeric,
	"other_rules" text,
	"change_summary" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investment_policy_versions_number_positive" CHECK (version_number > 0),
	CONSTRAINT "investment_policy_versions_goals" CHECK (length(btrim(goals)) > 0 and char_length(goals) <= 2000),
	CONSTRAINT "investment_policy_versions_summary" CHECK (length(btrim(change_summary)) > 0 and char_length(change_summary) <= 2000),
	CONSTRAINT "investment_policy_versions_other_rules" CHECK (other_rules is null or char_length(other_rules) <= 4000),
	CONSTRAINT "investment_policy_versions_horizon" CHECK (horizon_years is null or horizon_years between 1 and 100),
	CONSTRAINT "investment_policy_versions_limits" CHECK (coalesce(max_position_percent > 0 and max_position_percent <= 100, true)
        and coalesce(max_sector_percent > 0 and max_sector_percent <= 100, true)
        and coalesce(max_speculative_percent > 0 and max_speculative_percent <= 100, true)
        and coalesce(required_return_percent > -100 and required_return_percent <= 1000, true))
);
--> statement-breakpoint
ALTER TABLE "investment_policy_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investment_policy_versions" ADD CONSTRAINT "investment_policy_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "investment_policy_versions_user_number_uq" ON "investment_policy_versions" USING btree ("user_id","version_number");--> statement-breakpoint
CREATE POLICY "investment_policy_versions_select_own" ON "investment_policy_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("investment_policy_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "investment_policy_versions_insert_own" ON "investment_policy_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("investment_policy_versions"."user_id" = (select auth.uid()));