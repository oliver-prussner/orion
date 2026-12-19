CREATE TYPE "public"."thesis_check_status" AS ENUM('pass', 'fail', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."cash_flow_form" AS ENUM('4C', '5B');--> statement-breakpoint
ALTER TYPE "public"."automation_kind" ADD VALUE 'thesis_broken';--> statement-breakpoint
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
	CONSTRAINT "thesis_checks_source" CHECK (source in ('statements', 'prices', 'manual')),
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
ALTER TABLE "theses" ADD COLUMN "pillars" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "theses" ADD COLUMN "sell_conditions" text;--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_thesis_id_theses_id_fk" FOREIGN KEY ("thesis_id") REFERENCES "public"."theses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flow_reports" ADD CONSTRAINT "cash_flow_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flow_reports" ADD CONSTRAINT "cash_flow_reports_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thesis_checks_thesis_key_idx" ON "thesis_checks" USING btree ("thesis_id","indicator_key","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_flow_reports_quarter_uq" ON "cash_flow_reports" USING btree ("user_id","security_id","quarter_ended");--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_pillars_array" CHECK (jsonb_typeof(pillars) = 'array' and jsonb_array_length(pillars) <= 6);--> statement-breakpoint
CREATE POLICY "thesis_checks_select_own" ON "thesis_checks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("thesis_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "thesis_checks_insert_own" ON "thesis_checks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("thesis_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_select_own" ON "cash_flow_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_insert_own" ON "cash_flow_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_delete_own" ON "cash_flow_reports" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Thesis checks are a permanent record of each evaluation (issue #191).
CREATE TRIGGER thesis_checks_permanent BEFORE UPDATE OR DELETE ON public.thesis_checks FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
