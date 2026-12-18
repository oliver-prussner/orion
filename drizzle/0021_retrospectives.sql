CREATE TABLE "retrospectives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"decision_id" uuid,
	"valuation_version_id" uuid,
	"written_on" date NOT NULL,
	"went_right" text,
	"went_wrong" text,
	"failed_assumptions" text,
	"lessons" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retrospectives_lessons_not_blank" CHECK (length(btrim(lessons)) > 0),
	CONSTRAINT "retrospectives_lengths" CHECK (char_length(lessons) <= 4000 and coalesce(char_length(went_right), 0) <= 4000 and coalesce(char_length(went_wrong), 0) <= 4000 and coalesce(char_length(failed_assumptions), 0) <= 4000)
);
--> statement-breakpoint
ALTER TABLE "retrospectives" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retrospectives" ADD CONSTRAINT "retrospectives_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retrospectives" ADD CONSTRAINT "retrospectives_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retrospectives" ADD CONSTRAINT "retrospectives_decision_id_investment_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "public"."investment_decisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retrospectives" ADD CONSTRAINT "retrospectives_valuation_version_id_valuation_versions_id_fk" FOREIGN KEY ("valuation_version_id") REFERENCES "public"."valuation_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "retrospectives_user_security_idx" ON "retrospectives" USING btree ("user_id","security_id","written_on");--> statement-breakpoint
CREATE POLICY "retrospectives_select_own" ON "retrospectives" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("retrospectives"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "retrospectives_insert_own" ON "retrospectives" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("retrospectives"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Retrospectives are a permanent record (PRODUCT_SPEC §12): never changed or deleted.
CREATE OR REPLACE FUNCTION public.retrospectives_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'retrospectives are a permanent record; write a new one instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER retrospectives_immutable BEFORE UPDATE OR DELETE ON public.retrospectives FOR EACH ROW EXECUTE FUNCTION public.retrospectives_immutable_guard();
--> statement-breakpoint
-- A linked decision or valuation must be the same user's, on the same security.
CREATE OR REPLACE FUNCTION public.retrospectives_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.decision_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.investment_decisions d WHERE d.id = NEW.decision_id AND d.user_id = NEW.user_id AND d.security_id = NEW.security_id
  ) THEN
    RAISE EXCEPTION 'decision % is not this user''s decision on this security', NEW.decision_id;
  END IF;
  IF NEW.valuation_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.valuation_versions v WHERE v.id = NEW.valuation_version_id AND v.user_id = NEW.user_id AND v.security_id = NEW.security_id
  ) THEN
    RAISE EXCEPTION 'valuation % is not this user''s valuation of this security', NEW.valuation_version_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER retrospectives_same_user BEFORE INSERT ON public.retrospectives FOR EACH ROW EXECUTE FUNCTION public.retrospectives_same_user();
