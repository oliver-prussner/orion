CREATE TYPE "public"."valuation_draft_status" AS ENUM('pending', 'used', 'discarded');--> statement-breakpoint
CREATE TABLE "valuation_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"inputs" jsonb NOT NULL,
	"notes" text,
	"source" text NOT NULL,
	"status" "valuation_draft_status" DEFAULT 'pending' NOT NULL,
	"used_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "valuation_drafts_notes_length" CHECK (notes is null or char_length(notes) <= 5000),
	CONSTRAINT "valuation_drafts_source_length" CHECK (char_length(source) between 1 and 200),
	CONSTRAINT "valuation_drafts_decided" CHECK ((status = 'pending') = (decided_at is null)),
	CONSTRAINT "valuation_drafts_used_version" CHECK ((status = 'used') = (used_version_id is not null))
);
--> statement-breakpoint
ALTER TABLE "valuation_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "valuation_drafts" ADD CONSTRAINT "valuation_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuation_drafts" ADD CONSTRAINT "valuation_drafts_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuation_drafts" ADD CONSTRAINT "valuation_drafts_used_version_id_valuation_versions_id_fk" FOREIGN KEY ("used_version_id") REFERENCES "public"."valuation_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "valuation_drafts_user_security_status_idx" ON "valuation_drafts" USING btree ("user_id","security_id","status");--> statement-breakpoint
CREATE POLICY "valuation_drafts_select_own" ON "valuation_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("valuation_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "valuation_drafts_insert_own" ON "valuation_drafts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("valuation_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "valuation_drafts_update_own" ON "valuation_drafts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("valuation_drafts"."user_id" = (select auth.uid())) WITH CHECK ("valuation_drafts"."user_id" = (select auth.uid()));