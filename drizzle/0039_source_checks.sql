CREATE TYPE "public"."claim_verdict" AS ENUM('checked', 'outdated', 'conflicting');--> statement-breakpoint
CREATE TYPE "public"."source_check_outcome" AS ENUM('reachable', 'not_found', 'unreachable', 'refused', 'wrong_type');--> statement-breakpoint
CREATE TABLE "claim_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"verdict" "claim_verdict" NOT NULL,
	"note" text,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_reviews_note_length" CHECK (note is null or char_length(btrim(note)) between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "claim_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "source_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" "source_check_outcome" NOT NULL,
	"http_status" integer,
	"final_url" text,
	"content_type" text,
	"bytes_read" bigint DEFAULT 0 NOT NULL,
	"sha256" text,
	"truncated" boolean DEFAULT false NOT NULL,
	"note" text NOT NULL,
	"excerpts_found" integer DEFAULT 0 NOT NULL,
	"excerpts_checked" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "source_checks_sha256_format" CHECK (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "source_checks_note_length" CHECK (char_length(note) between 1 and 500),
	CONSTRAINT "source_checks_excerpts" CHECK (excerpts_found between 0 and excerpts_checked)
);
--> statement-breakpoint
ALTER TABLE "source_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claim_reviews" ADD CONSTRAINT "claim_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_reviews" ADD CONSTRAINT "claim_reviews_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_checks" ADD CONSTRAINT "source_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_checks" ADD CONSTRAINT "source_checks_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claim_reviews_claim_idx" ON "claim_reviews" USING btree ("claim_id","reviewed_at");--> statement-breakpoint
CREATE INDEX "source_checks_source_idx" ON "source_checks" USING btree ("source_id","checked_at");--> statement-breakpoint
CREATE POLICY "claim_reviews_select_own" ON "claim_reviews" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("claim_reviews"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_reviews_insert_own" ON "claim_reviews" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("claim_reviews"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "source_checks_select_own" ON "source_checks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("source_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "source_checks_insert_own" ON "source_checks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("source_checks"."user_id" = (select auth.uid()));