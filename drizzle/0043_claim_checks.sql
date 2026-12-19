CREATE TYPE "public"."claim_check_status" AS ENUM('pending', 'accepted', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."claim_check_verdict" AS ENUM('supported', 'contradicted', 'not_found');--> statement-breakpoint
CREATE TABLE "claim_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"verdict" "claim_check_verdict" NOT NULL,
	"excerpt" text,
	"source_read_on" date NOT NULL,
	"note" text,
	"checked_by" text NOT NULL,
	"status" "claim_check_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "claim_checks_excerpt" CHECK ((verdict = 'not_found') or char_length(btrim(coalesce(excerpt, ''))) between 1 and 2000),
	CONSTRAINT "claim_checks_excerpt_length" CHECK (excerpt is null or char_length(excerpt) <= 2000),
	CONSTRAINT "claim_checks_note_length" CHECK (note is null or char_length(btrim(note)) between 1 and 1000),
	CONSTRAINT "claim_checks_checked_by" CHECK (char_length(checked_by) between 1 and 200),
	CONSTRAINT "claim_checks_decided" CHECK ((status = 'pending') = (decided_at is null))
);
--> statement-breakpoint
ALTER TABLE "claim_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claim_checks" ADD CONSTRAINT "claim_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_checks" ADD CONSTRAINT "claim_checks_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claim_checks_claim_idx" ON "claim_checks" USING btree ("claim_id","created_at");--> statement-breakpoint
CREATE POLICY "claim_checks_select_own" ON "claim_checks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("claim_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_checks_insert_own" ON "claim_checks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("claim_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_checks_update_own" ON "claim_checks" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("claim_checks"."user_id" = (select auth.uid())) WITH CHECK ("claim_checks"."user_id" = (select auth.uid()));