CREATE TYPE "public"."prediction_kind" AS ENUM('scenario_probabilities', 'expected_return');--> statement-breakpoint
CREATE TABLE "prediction_resolutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"prediction_id" uuid NOT NULL,
	"resolved_on" date NOT NULL,
	"outcome" jsonb NOT NULL,
	"brier_score" numeric,
	"error" numeric,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prediction_resolutions_score" CHECK ((brier_score is null) <> (error is null)),
	CONSTRAINT "prediction_resolutions_brier_range" CHECK (brier_score is null or (brier_score >= 0 and brier_score <= 2))
);
--> statement-breakpoint
ALTER TABLE "prediction_resolutions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" "prediction_kind" NOT NULL,
	"valuation_version_id" uuid NOT NULL,
	"horizon_years" integer NOT NULL,
	"made_on" date NOT NULL,
	"known_at" timestamp with time zone NOT NULL,
	"resolves_on" date NOT NULL,
	"statement" text NOT NULL,
	"prediction" jsonb NOT NULL,
	"resolution_rule" jsonb NOT NULL,
	"risk_tier" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "predictions_horizon" CHECK (horizon_years between 1 and 30),
	CONSTRAINT "predictions_resolves_after" CHECK (resolves_on > made_on),
	CONSTRAINT "predictions_statement_present" CHECK (length(btrim(statement)) > 0),
	CONSTRAINT "predictions_risk_tier" CHECK (risk_tier is null or risk_tier in ('quality', 'value', 'growth', 'speculative'))
);
--> statement-breakpoint
ALTER TABLE "predictions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "prediction_resolutions" ADD CONSTRAINT "prediction_resolutions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prediction_resolutions" ADD CONSTRAINT "prediction_resolutions_prediction_id_predictions_id_fk" FOREIGN KEY ("prediction_id") REFERENCES "public"."predictions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_valuation_version_id_valuation_versions_id_fk" FOREIGN KEY ("valuation_version_id") REFERENCES "public"."valuation_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "prediction_resolutions_prediction_uq" ON "prediction_resolutions" USING btree ("prediction_id");--> statement-breakpoint
CREATE INDEX "prediction_resolutions_user_idx" ON "prediction_resolutions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "predictions_source_uq" ON "predictions" USING btree ("valuation_version_id","kind","horizon_years");--> statement-breakpoint
CREATE INDEX "predictions_user_security_idx" ON "predictions" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE INDEX "predictions_user_resolves_idx" ON "predictions" USING btree ("user_id","resolves_on");--> statement-breakpoint
CREATE POLICY "prediction_resolutions_select_own" ON "prediction_resolutions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("prediction_resolutions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "prediction_resolutions_insert_own" ON "prediction_resolutions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("prediction_resolutions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "predictions_select_own" ON "predictions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("predictions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "predictions_insert_own" ON "predictions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("predictions"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Predictions and their resolutions are immutable (issue #196): rows are only
-- removed when their user is deleted (the cascade runs after the user row is gone).
CREATE OR REPLACE FUNCTION public.predictions_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = OLD.user_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER predictions_immutable BEFORE UPDATE OR DELETE ON public.predictions FOR EACH ROW EXECUTE FUNCTION public.predictions_immutable_guard();
--> statement-breakpoint
CREATE TRIGGER prediction_resolutions_immutable BEFORE UPDATE OR DELETE ON public.prediction_resolutions FOR EACH ROW EXECUTE FUNCTION public.predictions_immutable_guard();
--> statement-breakpoint
-- A prediction belongs to the user and security of its valuation version; a resolution to its prediction's user.
CREATE OR REPLACE FUNCTION public.predictions_owner_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_TABLE_NAME = 'predictions' THEN
    IF NOT EXISTS (SELECT 1 FROM public.valuation_versions v WHERE v.id = NEW.valuation_version_id AND v.user_id = NEW.user_id AND v.security_id = NEW.security_id) THEN
      RAISE EXCEPTION 'valuation version % does not belong to the prediction''s user and security', NEW.valuation_version_id;
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.predictions p WHERE p.id = NEW.prediction_id AND p.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'prediction % does not belong to the resolution''s user', NEW.prediction_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER predictions_owner BEFORE INSERT ON public.predictions FOR EACH ROW EXECUTE FUNCTION public.predictions_owner_guard();
--> statement-breakpoint
CREATE TRIGGER prediction_resolutions_owner BEFORE INSERT ON public.prediction_resolutions FOR EACH ROW EXECUTE FUNCTION public.predictions_owner_guard();
