CREATE TYPE "public"."score_draft_status" AS ENUM('pending', 'used', 'discarded');--> statement-breakpoint
CREATE TABLE "score_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" "score_kind" NOT NULL,
	"template_id" text NOT NULL,
	"judgements" jsonb NOT NULL,
	"metrics" jsonb NOT NULL,
	"notes" text,
	"source" text NOT NULL,
	"status" "score_draft_status" DEFAULT 'pending' NOT NULL,
	"used_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "score_drafts_notes_length" CHECK (notes is null or char_length(notes) <= 5000),
	CONSTRAINT "score_drafts_source_length" CHECK (char_length(source) between 1 and 200),
	CONSTRAINT "score_drafts_decided" CHECK ((status = 'pending') = (decided_at is null)),
	CONSTRAINT "score_drafts_used_run" CHECK ((status = 'used') = (used_run_id is not null))
);
--> statement-breakpoint
ALTER TABLE "score_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "score_drafts" ADD CONSTRAINT "score_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_drafts" ADD CONSTRAINT "score_drafts_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_drafts" ADD CONSTRAINT "score_drafts_used_run_id_score_runs_id_fk" FOREIGN KEY ("used_run_id") REFERENCES "public"."score_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "score_drafts_user_security_status_idx" ON "score_drafts" USING btree ("user_id","security_id","status");--> statement-breakpoint
CREATE POLICY "score_drafts_select_own" ON "score_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("score_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "score_drafts_insert_own" ON "score_drafts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("score_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "score_drafts_update_own" ON "score_drafts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("score_drafts"."user_id" = (select auth.uid())) WITH CHECK ("score_drafts"."user_id" = (select auth.uid()));