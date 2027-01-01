ALTER TABLE "first_looks" ADD COLUMN "withdrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "first_looks" ADD COLUMN "withdrawn_reason" text;--> statement-breakpoint
ALTER TABLE "first_looks" ADD CONSTRAINT "first_looks_withdrawn" CHECK ((withdrawn_at is null) = (withdrawn_reason is null));--> statement-breakpoint
CREATE POLICY "first_looks_update_own" ON "first_looks" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("first_looks"."user_id" = (select auth.uid())) WITH CHECK ("first_looks"."user_id" = (select auth.uid()));