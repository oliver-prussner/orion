CREATE TYPE "public"."claim_outcome" AS ENUM('right', 'partly', 'wrong');--> statement-breakpoint
CREATE TABLE "claim_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"outcome" "claim_outcome" NOT NULL,
	"resolved_on" date NOT NULL,
	"evidence" text NOT NULL,
	"note" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_outcomes_evidence_length" CHECK (char_length(btrim(evidence)) between 1 and 300),
	CONSTRAINT "claim_outcomes_note_length" CHECK (note is null or char_length(btrim(note)) between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "claim_outcomes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claim_outcomes" ADD CONSTRAINT "claim_outcomes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_outcomes" ADD CONSTRAINT "claim_outcomes_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claim_outcomes_claim_idx" ON "claim_outcomes" USING btree ("claim_id","recorded_at");--> statement-breakpoint
CREATE POLICY "claim_outcomes_select_own" ON "claim_outcomes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("claim_outcomes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_outcomes_insert_own" ON "claim_outcomes" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("claim_outcomes"."user_id" = (select auth.uid()));