CREATE TYPE "public"."outcome_source" AS ENUM('statements', 'manual');--> statement-breakpoint
CREATE TABLE "outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"fiscal_period" text NOT NULL,
	"period_end" date NOT NULL,
	"metric" text NOT NULL,
	"value" numeric NOT NULL,
	"currency" char(3) NOT NULL,
	"source" "outcome_source" NOT NULL,
	"source_detail" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outcomes_metric" CHECK (metric in ('revenue', 'ebit', 'free_cash_flow')),
	CONSTRAINT "outcomes_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "outcomes_fiscal_period_length" CHECK (char_length(btrim(fiscal_period)) between 1 and 20),
	CONSTRAINT "outcomes_source_detail_length" CHECK (char_length(btrim(source_detail)) between 1 and 300)
);
--> statement-breakpoint
ALTER TABLE "outcomes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outcomes" ADD CONSTRAINT "outcomes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outcomes" ADD CONSTRAINT "outcomes_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outcomes_user_security_period_idx" ON "outcomes" USING btree ("user_id","security_id","fiscal_period","metric","recorded_at");--> statement-breakpoint
CREATE POLICY "outcomes_select_own" ON "outcomes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("outcomes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "outcomes_insert_own" ON "outcomes" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("outcomes"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Outcomes are a permanent record: a correction is a newer row, never an edit.
CREATE OR REPLACE FUNCTION public.outcomes_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'outcomes are immutable; record a correction as a new row instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outcomes_immutable BEFORE UPDATE OR DELETE ON public.outcomes FOR EACH ROW EXECUTE FUNCTION public.outcomes_immutable_guard();
