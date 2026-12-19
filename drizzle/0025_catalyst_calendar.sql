CREATE TYPE "public"."catalyst_kind" AS ENUM('results', 'agm', 'ex_dividend', 'dividend_payment', 'investor_day', 'other');--> statement-breakpoint
ALTER TYPE "public"."automation_kind" ADD VALUE 'catalyst_reminder';--> statement-breakpoint
CREATE TABLE "catalyst_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" "catalyst_kind" NOT NULL,
	"event_date" date NOT NULL,
	"confirmed" boolean DEFAULT false NOT NULL,
	"title" text NOT NULL,
	"source_description" text NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalyst_events_title_length" CHECK (char_length(btrim(title)) between 1 and 200),
	CONSTRAINT "catalyst_events_source_length" CHECK (char_length(btrim(source_description)) between 1 and 500),
	CONSTRAINT "catalyst_events_source_url" CHECK (source_url is null or source_url ~ '^https://')
);
--> statement-breakpoint
ALTER TABLE "catalyst_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalyst_events" ADD CONSTRAINT "catalyst_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalyst_events" ADD CONSTRAINT "catalyst_events_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalyst_events_user_date_idx" ON "catalyst_events" USING btree ("user_id","event_date");--> statement-breakpoint
CREATE POLICY "catalyst_events_select_own" ON "catalyst_events" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("catalyst_events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "catalyst_events_insert_own" ON "catalyst_events" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("catalyst_events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "catalyst_events_update_own" ON "catalyst_events" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("catalyst_events"."user_id" = (select auth.uid())) WITH CHECK ("catalyst_events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "catalyst_events_delete_own" ON "catalyst_events" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("catalyst_events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER catalyst_events_set_updated_at BEFORE UPDATE ON public.catalyst_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
