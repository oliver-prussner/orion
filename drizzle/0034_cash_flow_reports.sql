CREATE TYPE "public"."cash_flow_form" AS ENUM('4C', '5B');--> statement-breakpoint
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
ALTER TABLE "cash_flow_reports" ADD CONSTRAINT "cash_flow_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_flow_reports" ADD CONSTRAINT "cash_flow_reports_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_flow_reports_quarter_uq" ON "cash_flow_reports" USING btree ("user_id","security_id","quarter_ended");--> statement-breakpoint
CREATE POLICY "cash_flow_reports_select_own" ON "cash_flow_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_insert_own" ON "cash_flow_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("cash_flow_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "cash_flow_reports_delete_own" ON "cash_flow_reports" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("cash_flow_reports"."user_id" = (select auth.uid()));