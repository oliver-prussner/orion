CREATE TYPE "public"."valuation_method" AS ENUM('dcf');--> statement-breakpoint
CREATE TYPE "public"."valuation_scenario" AS ENUM('bear', 'base', 'bull');--> statement-breakpoint
CREATE TABLE "valuation_forecasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"scenario" "valuation_scenario" NOT NULL,
	"year" integer NOT NULL,
	"fiscal_period" text NOT NULL,
	"metric" text NOT NULL,
	"value" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valuation_forecasts_metric" CHECK (metric in ('revenue', 'ebit', 'free_cash_flow'))
);
--> statement-breakpoint
ALTER TABLE "valuation_forecasts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "valuation_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"method" "valuation_method" NOT NULL,
	"as_of" date NOT NULL,
	"currency" char(3) NOT NULL,
	"base_value_per_share" numeric NOT NULL,
	"low_value_per_share" numeric NOT NULL,
	"high_value_per_share" numeric NOT NULL,
	"weighted_value_per_share" numeric,
	"inputs" jsonb NOT NULL,
	"outputs" jsonb NOT NULL,
	"data_snapshot" jsonb NOT NULL,
	"notes" text,
	"change_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valuation_versions_number_positive" CHECK (version_number > 0),
	CONSTRAINT "valuation_versions_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "valuation_versions_range" CHECK (low_value_per_share <= high_value_per_share),
	CONSTRAINT "valuation_versions_notes_length" CHECK (notes is null or char_length(notes) <= 5000),
	CONSTRAINT "valuation_versions_change_summary" CHECK (version_number = 1 or (change_summary is not null and length(btrim(change_summary)) > 0))
);
--> statement-breakpoint
ALTER TABLE "valuation_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "valuation_forecasts" ADD CONSTRAINT "valuation_forecasts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuation_forecasts" ADD CONSTRAINT "valuation_forecasts_version_id_valuation_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."valuation_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuation_versions" ADD CONSTRAINT "valuation_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valuation_versions" ADD CONSTRAINT "valuation_versions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "valuation_forecasts_uq" ON "valuation_forecasts" USING btree ("version_id","scenario","year","metric");--> statement-breakpoint
CREATE UNIQUE INDEX "valuation_versions_user_security_number_uq" ON "valuation_versions" USING btree ("user_id","security_id","version_number");--> statement-breakpoint
CREATE INDEX "valuation_versions_user_created_idx" ON "valuation_versions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE POLICY "valuation_forecasts_select_own" ON "valuation_forecasts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("valuation_forecasts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "valuation_forecasts_insert_own" ON "valuation_forecasts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("valuation_forecasts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "valuation_versions_select_own" ON "valuation_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("valuation_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "valuation_versions_insert_own" ON "valuation_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("valuation_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Valuation versions and forecasts are immutable (PRODUCT_SPEC §5, CLAUDE.md §4):
-- a correction is a new version. Forecasts must belong to a version of the same user.
CREATE OR REPLACE FUNCTION public.valuation_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable; save a new valuation version instead', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER valuation_versions_immutable BEFORE UPDATE OR DELETE ON public.valuation_versions FOR EACH ROW EXECUTE FUNCTION public.valuation_immutable_guard();
--> statement-breakpoint
CREATE TRIGGER valuation_forecasts_immutable BEFORE UPDATE OR DELETE ON public.valuation_forecasts FOR EACH ROW EXECUTE FUNCTION public.valuation_immutable_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valuation_forecasts_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.valuation_versions v WHERE v.id = NEW.version_id AND v.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'valuation version % does not belong to the forecast''s user', NEW.version_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER valuation_forecasts_same_user BEFORE INSERT ON public.valuation_forecasts FOR EACH ROW EXECUTE FUNCTION public.valuation_forecasts_same_user();
