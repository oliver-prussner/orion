CREATE TYPE "public"."statement_draft_status" AS ENUM('pending', 'imported', 'discarded');--> statement-breakpoint
CREATE TABLE "statement_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"exchange" text NOT NULL,
	"code" text NOT NULL,
	"company_name" text NOT NULL,
	"periods" jsonb NOT NULL,
	"body" text NOT NULL,
	"source" text NOT NULL,
	"status" "statement_draft_status" DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "statement_drafts_body_size" CHECK (octet_length(body) between 2 and 524288),
	CONSTRAINT "statement_drafts_text_lengths" CHECK (char_length(code) between 1 and 10 and char_length(company_name) between 1 and 200 and char_length(source) between 1 and 200),
	CONSTRAINT "statement_drafts_decided" CHECK ((status = 'pending') = (decided_at is null))
);
--> statement-breakpoint
ALTER TABLE "statement_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "statement_drafts" ADD CONSTRAINT "statement_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "statement_drafts_user_status_idx" ON "statement_drafts" USING btree ("user_id","status");--> statement-breakpoint
CREATE POLICY "statement_drafts_select_own" ON "statement_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("statement_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "statement_drafts_insert_own" ON "statement_drafts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("statement_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "statement_drafts_update_own" ON "statement_drafts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("statement_drafts"."user_id" = (select auth.uid())) WITH CHECK ("statement_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER statement_drafts_set_updated_at BEFORE UPDATE ON public.statement_drafts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
