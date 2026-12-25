CREATE TYPE "public"."link_draft_status" AS ENUM('pending', 'accepted', 'discarded');--> statement-breakpoint
CREATE TABLE "link_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" "relationship_kind" NOT NULL,
	"this_is" text NOT NULL,
	"other_kind" text NOT NULL,
	"other_security_id" uuid,
	"other_name" text,
	"category" "evidence_category" NOT NULL,
	"source" jsonb,
	"note" text,
	"valid_from" date,
	"proposer" text NOT NULL,
	"status" "link_draft_status" DEFAULT 'pending' NOT NULL,
	"relationship_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "link_drafts_this_is" CHECK (this_is in ('from', 'to')),
	CONSTRAINT "link_drafts_other" CHECK ((other_kind = 'security') = (other_security_id is not null) and (other_kind = 'security' or char_length(btrim(other_name)) between 1 and 200)),
	CONSTRAINT "link_drafts_not_self" CHECK (other_security_id is distinct from security_id),
	CONSTRAINT "link_drafts_note_length" CHECK (note is null or char_length(note) <= 1000),
	CONSTRAINT "link_drafts_proposer_length" CHECK (char_length(proposer) between 1 and 200),
	CONSTRAINT "link_drafts_decided" CHECK ((status = 'pending') = (decided_at is null))
);
--> statement-breakpoint
ALTER TABLE "link_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "link_drafts" ADD CONSTRAINT "link_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_drafts" ADD CONSTRAINT "link_drafts_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_drafts" ADD CONSTRAINT "link_drafts_other_security_id_securities_id_fk" FOREIGN KEY ("other_security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_drafts" ADD CONSTRAINT "link_drafts_relationship_id_relationships_id_fk" FOREIGN KEY ("relationship_id") REFERENCES "public"."relationships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "link_drafts_user_security_status_idx" ON "link_drafts" USING btree ("user_id","security_id","status");--> statement-breakpoint
CREATE POLICY "link_drafts_select_own" ON "link_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("link_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "link_drafts_insert_own" ON "link_drafts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("link_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "link_drafts_update_own" ON "link_drafts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("link_drafts"."user_id" = (select auth.uid())) WITH CHECK ("link_drafts"."user_id" = (select auth.uid()));