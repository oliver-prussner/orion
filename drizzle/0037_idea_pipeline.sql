CREATE TYPE "public"."idea_stage" AS ENUM('spotted', 'triaged', 'researched', 'decided', 'dropped');--> statement-breakpoint
CREATE TABLE "idea_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"stage" "idea_stage" NOT NULL,
	"reason" text NOT NULL,
	"source" text,
	"occurred_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idea_steps_reason_length" CHECK (char_length(btrim(reason)) between 1 and 1000),
	CONSTRAINT "idea_steps_source" CHECK ((stage = 'spotted') = (source is not null) and (source is null or char_length(btrim(source)) between 1 and 300))
);
--> statement-breakpoint
ALTER TABLE "idea_steps" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "idea_steps" ADD CONSTRAINT "idea_steps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_steps" ADD CONSTRAINT "idea_steps_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idea_steps_user_security_idx" ON "idea_steps" USING btree ("user_id","security_id","created_at");--> statement-breakpoint
CREATE POLICY "idea_steps_select_own" ON "idea_steps" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("idea_steps"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "idea_steps_insert_own" ON "idea_steps" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("idea_steps"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Idea steps are a permanent record (issue #203).
CREATE TRIGGER idea_steps_permanent BEFORE UPDATE OR DELETE ON public.idea_steps FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
