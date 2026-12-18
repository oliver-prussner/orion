CREATE TYPE "public"."outcome_source" AS ENUM('statement', 'manual');--> statement-breakpoint
CREATE TABLE "outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"fiscal_period" text NOT NULL,
	"period_end" date NOT NULL,
	"metric" text NOT NULL,
	"value" numeric NOT NULL,
	"currency" char(3) NOT NULL,
	"source_kind" "outcome_source" NOT NULL,
	"source" jsonb NOT NULL,
	"supersedes_id" uuid,
	"correction_reason" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outcomes_metric" CHECK (metric in ('revenue', 'ebit', 'free_cash_flow')),
	CONSTRAINT "outcomes_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "outcomes_fiscal_period_present" CHECK (length(btrim(fiscal_period)) > 0),
	CONSTRAINT "outcomes_correction_reason" CHECK ((supersedes_id is null) = (correction_reason is null) and (correction_reason is null or length(btrim(correction_reason)) > 0))
);
--> statement-breakpoint
ALTER TABLE "outcomes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outcomes" ADD CONSTRAINT "outcomes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outcomes" ADD CONSTRAINT "outcomes_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outcomes" ADD CONSTRAINT "outcomes_supersedes_id_outcomes_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."outcomes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outcomes_first_uq" ON "outcomes" USING btree ("user_id","security_id","period_end","metric") WHERE supersedes_id is null;--> statement-breakpoint
CREATE UNIQUE INDEX "outcomes_supersedes_uq" ON "outcomes" USING btree ("supersedes_id");--> statement-breakpoint
CREATE INDEX "outcomes_user_security_idx" ON "outcomes" USING btree ("user_id","security_id","period_end");--> statement-breakpoint
CREATE POLICY "outcomes_select_own" ON "outcomes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("outcomes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "outcomes_insert_own" ON "outcomes" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("outcomes"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Outcomes are immutable (PRODUCT_SPEC §12): a correction is a new row that supersedes the old one.
CREATE OR REPLACE FUNCTION public.outcomes_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'outcomes are immutable; record a correction instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outcomes_immutable BEFORE UPDATE OR DELETE ON public.outcomes FOR EACH ROW EXECUTE FUNCTION public.outcomes_immutable_guard();
--> statement-breakpoint
-- A correction must supersede an outcome of the same user, security, period and metric.
CREATE OR REPLACE FUNCTION public.outcomes_supersedes_same() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.outcomes o
    WHERE o.id = NEW.supersedes_id AND o.user_id = NEW.user_id AND o.security_id = NEW.security_id
      AND o.period_end = NEW.period_end AND o.metric = NEW.metric
  ) THEN
    RAISE EXCEPTION 'outcome % is not an earlier record of the same figure', NEW.supersedes_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outcomes_supersedes_same BEFORE INSERT ON public.outcomes FOR EACH ROW EXECUTE FUNCTION public.outcomes_supersedes_same();
