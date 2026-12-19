DROP INDEX "corporate_actions_security_type_date_provider_uq";--> statement-breakpoint
DROP INDEX "financial_reports_period_uq";--> statement-breakpoint
ALTER TABLE "corporate_actions" ADD COLUMN "known_at" timestamp with time zone;--> statement-breakpoint
UPDATE "corporate_actions" SET "known_at" = "retrieved_at";--> statement-breakpoint
ALTER TABLE "corporate_actions" ALTER COLUMN "known_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_actions" ADD COLUMN "supersedes_id" uuid;--> statement-breakpoint
ALTER TABLE "corporate_actions" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "financial_reports" ADD COLUMN "known_at" timestamp with time zone;--> statement-breakpoint
UPDATE "financial_reports" SET "known_at" = "retrieved_at";--> statement-breakpoint
ALTER TABLE "financial_reports" ALTER COLUMN "known_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "financial_reports" ADD COLUMN "supersedes_id" uuid;--> statement-breakpoint
ALTER TABLE "financial_reports" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "demerger_rollover" boolean;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "ex_date" date;--> statement-breakpoint
ALTER TABLE "corporate_actions" ADD CONSTRAINT "corporate_actions_supersedes_id_corporate_actions_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."corporate_actions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_reports" ADD CONSTRAINT "financial_reports_supersedes_id_financial_reports_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."financial_reports"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_actions_supersedes_uq" ON "corporate_actions" USING btree ("supersedes_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_reports_supersedes_uq" ON "financial_reports" USING btree ("supersedes_id");--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_actions_security_type_date_provider_uq" ON "corporate_actions" USING btree ("security_id","type","ex_date","provider") WHERE superseded_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "financial_reports_period_uq" ON "financial_reports" USING btree ("security_id","statement_type","period_length","period_end","provider") WHERE superseded_at is null;--> statement-breakpoint
ALTER TABLE "corporate_actions" ADD CONSTRAINT "corporate_actions_superseded_after_known" CHECK (superseded_at is null or superseded_at >= known_at);--> statement-breakpoint
ALTER TABLE "financial_reports" ADD CONSTRAINT "financial_reports_superseded_after_known" CHECK (superseded_at is null or superseded_at >= known_at);--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_demerger_rollover_only_demergers" CHECK (type::text = 'demerger' or demerger_rollover is null);--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_ex_date_only_dividends" CHECK (ex_date is null or (type::text = 'dividend' and ex_date <= trade_date));