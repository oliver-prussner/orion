CREATE TYPE "public"."alert_level" AS ENUM('act_now', 'review_today', 'for_record');--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "level" "alert_level" DEFAULT 'review_today' NOT NULL;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "pushed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "alerts_user_pushed_idx" ON "alerts" USING btree ("user_id","pushed_at");--> statement-breakpoint
-- Existing alerts get the level the rules would give them, as far as the stored rows tell (D-041).
UPDATE "alerts" a SET "level" = CASE
  WHEN au."kind"::text = 'thesis_broken' THEN 'act_now'::"alert_level"
  WHEN au."kind"::text = 'portfolio_summary' OR a."materiality" = 'info' THEN 'for_record'::"alert_level"
  WHEN au."kind"::text = 'events' AND a."materiality" <> 'material' THEN 'for_record'::"alert_level"
  ELSE 'review_today'::"alert_level" END
FROM "automations" au WHERE au."id" = a."automation_id";
