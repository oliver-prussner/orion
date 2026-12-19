ALTER TABLE "investment_decisions" ADD COLUMN "gate_override_reason" text;--> statement-breakpoint
ALTER TABLE "investment_policy_versions" ADD COLUMN "bear_case_max_age_days" integer;--> statement-breakpoint
ALTER TABLE "investment_policy_versions" ADD COLUMN "averaging_down_fall_percent" numeric;--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD CONSTRAINT "investment_decisions_gate_override_length" CHECK (gate_override_reason is null or char_length(btrim(gate_override_reason)) between 10 and 1000);--> statement-breakpoint
ALTER TABLE "investment_policy_versions" ADD CONSTRAINT "investment_policy_versions_bear_case_age" CHECK (bear_case_max_age_days is null or bear_case_max_age_days between 7 and 1095);--> statement-breakpoint
ALTER TABLE "investment_policy_versions" ADD CONSTRAINT "investment_policy_versions_averaging_down" CHECK (averaging_down_fall_percent is null or (averaging_down_fall_percent > 0 and averaging_down_fall_percent < 100));