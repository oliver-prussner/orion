CREATE TYPE "public"."news_check_status" AS ENUM('pending', 'agreed', 'dismissed');--> statement-breakpoint
CREATE TABLE "news_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"note" text NOT NULL,
	"source_url" text NOT NULL,
	"covers_through" date NOT NULL,
	"proposer" text NOT NULL,
	"status" "news_check_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "news_checks_text" CHECK (char_length(btrim(note)) between 1 and 1000 and source_url like 'https://%' and char_length(source_url) <= 2000 and char_length(proposer) between 1 and 200),
	CONSTRAINT "news_checks_decided" CHECK ((status = 'pending') = (decided_at is null))
);
--> statement-breakpoint
ALTER TABLE "news_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "news_checks" ADD CONSTRAINT "news_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "news_checks" ADD CONSTRAINT "news_checks_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "news_checks_one_pending_uq" ON "news_checks" USING btree ("user_id","security_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "news_checks_user_status_idx" ON "news_checks" USING btree ("user_id","status");--> statement-breakpoint
CREATE POLICY "news_checks_select_own" ON "news_checks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("news_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "news_checks_insert_own" ON "news_checks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("news_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "news_checks_update_own" ON "news_checks" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("news_checks"."user_id" = (select auth.uid())) WITH CHECK ("news_checks"."user_id" = (select auth.uid()));