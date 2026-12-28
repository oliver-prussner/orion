CREATE TYPE "public"."thesis_draft_status" AS ENUM('pending', 'saved', 'discarded');--> statement-breakpoint
CREATE TABLE "thesis_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"would_change_my_mind" text NOT NULL,
	"sell_conditions" text,
	"pillars" jsonb NOT NULL,
	"research_version_id" uuid,
	"proposer" text NOT NULL,
	"status" "thesis_draft_status" DEFAULT 'pending' NOT NULL,
	"thesis_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "thesis_drafts_text" CHECK (char_length(btrim(statement)) between 1 and 4000 and char_length(btrim(would_change_my_mind)) between 1 and 4000 and (sell_conditions is null or char_length(sell_conditions) <= 4000)),
	CONSTRAINT "thesis_drafts_pillars_array" CHECK (jsonb_typeof(pillars) = 'array' and jsonb_array_length(pillars) between 1 and 3),
	CONSTRAINT "thesis_drafts_proposer_length" CHECK (char_length(proposer) between 1 and 200),
	CONSTRAINT "thesis_drafts_decided" CHECK ((status = 'pending') = (decided_at is null))
);
--> statement-breakpoint
ALTER TABLE "thesis_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "thesis_drafts" ADD CONSTRAINT "thesis_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thesis_drafts" ADD CONSTRAINT "thesis_drafts_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thesis_drafts" ADD CONSTRAINT "thesis_drafts_research_version_id_research_versions_id_fk" FOREIGN KEY ("research_version_id") REFERENCES "public"."research_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thesis_drafts" ADD CONSTRAINT "thesis_drafts_thesis_id_theses_id_fk" FOREIGN KEY ("thesis_id") REFERENCES "public"."theses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "thesis_drafts_one_pending_uq" ON "thesis_drafts" USING btree ("user_id","security_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "thesis_drafts_user_status_idx" ON "thesis_drafts" USING btree ("user_id","status");--> statement-breakpoint
CREATE POLICY "thesis_drafts_select_own" ON "thesis_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("thesis_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "thesis_drafts_insert_own" ON "thesis_drafts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("thesis_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "thesis_drafts_update_own" ON "thesis_drafts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("thesis_drafts"."user_id" = (select auth.uid())) WITH CHECK ("thesis_drafts"."user_id" = (select auth.uid()));