CREATE TYPE "public"."alert_rating" AS ENUM('worth_reading', 'not_useful');--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD COLUMN "changed_by_orion" text;--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "rating" "alert_rating";--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "rated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD CONSTRAINT "investment_decisions_changed_by_orion_length" CHECK (changed_by_orion is null or char_length(btrim(changed_by_orion)) between 1 and 1000);--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_rating_dated" CHECK ((rating is null) = (rated_at is null));