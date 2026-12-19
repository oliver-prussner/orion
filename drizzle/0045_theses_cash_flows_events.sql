CREATE TYPE "public"."thesis_check_status" AS ENUM('pass', 'fail', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."cash_flow_form" AS ENUM('4C', '5B');--> statement-breakpoint
CREATE TYPE "public"."event_category" AS ENUM('results', 'periodic_report', 'dividend', 'capital', 'takeover', 'guidance', 'governance', 'ownership', 'other');--> statement-breakpoint
CREATE TYPE "public"."event_kind" AS ENUM('announcement', 'filing', 'insider_trade', 'short_position', 'macro_release', 'shared_link');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('active', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."automation_kind" ADD VALUE 'thesis_broken' BEFORE 'bias_review';--> statement-breakpoint
ALTER TYPE "public"."automation_kind" ADD VALUE 'events' BEFORE 'bias_review';--> statement-breakpoint
CREATE TABLE "thesis_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"thesis_id" uuid NOT NULL,
	"indicator_key" text NOT NULL,
	"status" "thesis_check_status" NOT NULL,
	"value" numeric,
	"period" text,
	"source" text NOT NULL,
	"note" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thesis_checks_source" CHECK (source in ('statements', 'prices', 'events', 'manual')),
	CONSTRAINT "thesis_checks_note_length" CHECK (note is null or char_length(note) <= 2000)
);
--> statement-breakpoint
ALTER TABLE "thesis_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "cash_flow_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"form" "cash_flow_form" NOT NULL,
	"quarter_ended" date NOT NULL,
	"currency" char(3) NOT NULL,
	"cash" numeric NOT NULL,
	"operating" numeric NOT NULL,
	"investing" numeric NOT NULL,
	"financing" numeric,
	"unused_facilities" numeric DEFAULT '0' NOT NULL,
	"shares_on_issue" numeric,
	"source_description" text NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_flow_reports_currency" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "cash_flow_reports_amounts" CHECK (cash >= 0 and unused_facilities >= 0 and (shares_on_issue is null or shares_on_issue > 0)),
	CONSTRAINT "cash_flow_reports_source_length" CHECK (char_length(btrim(source_description)) between 1 and 500),
	CONSTRAINT "cash_flow_reports_source_url" CHECK (source_url is null or source_url ~ '^https://')
);
--> statement-breakpoint
ALTER TABLE "cash_flow_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "event_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid,
	"security_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"kind" "event_kind" NOT NULL,
	"category" "event_category" DEFAULT 'other' NOT NULL,
	"occurred_on" date NOT NULL,
	"published_at" timestamp with time zone,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"materiality" "materiality" DEFAULT 'notable' NOT NULL,
	"status" "event_status" DEFAULT 'active' NOT NULL,
	"source" text NOT NULL,
	"source_description" text,
	"url" text,
	"external_id" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_title_length" CHECK (char_length(btrim(title)) between 1 and 300),
	CONSTRAINT "events_url_https" CHECK (url is null or url ~ '^https://'),
	CONSTRAINT "events_manual_owned" CHECK ((source = 'manual') = (user_id is not null)),
	CONSTRAINT "events_manual_source" CHECK (source <> 'manual' or char_length(btrim(coalesce(source_description, ''))) between 1 and 500),
	CONSTRAINT "events_provider_id" CHECK (source = 'manual' or external_id is not null)
);
--> statement-breakpoint
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "theses" ADD COLUMN "pillars" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "theses" ADD COLUMN "sell_conditions" text;--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_thesis_id_theses_id_fk" FOREIGN KEY ("thesis_id") REFERENCES "public"."theses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flow_reports" ADD CONSTRAINT "cash_flow_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flow_reports" ADD CONSTRAINT "cash_flow_reports_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thesis_checks_thesis_key_idx" ON "thesis_checks" USING btree ("thesis_id","indicator_key","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_flow_reports_quarter_uq" ON "cash_flow_reports" USING btree ("user_id","security_id","quarter_ended");--> statement-breakpoint
CREATE UNIQUE INDEX "event_links_event_security_uq" ON "event_links" USING btree ("event_id","security_id");--> statement-breakpoint
CREATE INDEX "event_links_security_idx" ON "event_links" USING btree ("security_id");--> statement-breakpoint
CREATE INDEX "events_occurred_idx" ON "events" USING btree ("occurred_on");--> statement-breakpoint
CREATE UNIQUE INDEX "events_source_external_id" ON "events" USING btree ("source","external_id") WHERE external_id is not null;--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_pillars_array" CHECK (jsonb_typeof(pillars) = 'array' and jsonb_array_length(pillars) <= 6);--> statement-breakpoint
CREATE POLICY "thesis_checks_select_own" ON "thesis_checks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("thesis_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "thesis_checks_insert_own" ON "thesis_checks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("thesis_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_select_own" ON "cash_flow_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_insert_own" ON "cash_flow_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_delete_own" ON "cash_flow_reports" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "event_links_select_readable" ON "event_links" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("event_links"."user_id" is null or "event_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "event_links_insert_own" ON "event_links" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("event_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "event_links_delete_own" ON "event_links" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("event_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "events_select_readable" ON "events" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("events"."user_id" is null or "events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "events_insert_own" ON "events" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "events_delete_own" ON "events" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("events"."user_id" = (select auth.uid()));
--> statement-breakpoint
-- Thesis checks are a permanent record of each evaluation (issue #191).
CREATE TRIGGER thesis_checks_permanent BEFORE UPDATE OR DELETE ON public.thesis_checks FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
--> statement-breakpoint
-- Provider events are a permanent record (point in time, ARCHITECTURE §12.7): no
-- updates at all, and only typed-in (owned) rows may be deleted. A correction is a new row.
CREATE OR REPLACE FUNCTION public.events_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% rows are a permanent record and cannot be changed', TG_TABLE_NAME;
  END IF;
  IF OLD.user_id IS NULL THEN
    RAISE EXCEPTION '% rows from a public source are a permanent record and cannot be deleted', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER events_permanent BEFORE UPDATE OR DELETE ON public.events FOR EACH ROW EXECUTE FUNCTION public.events_record_guard();
--> statement-breakpoint
CREATE TRIGGER event_links_permanent BEFORE UPDATE OR DELETE ON public.event_links FOR EACH ROW EXECUTE FUNCTION public.events_record_guard();
