CREATE TYPE "public"."bear_case_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TYPE "public"."bear_case_verdict" AS ENUM('strong', 'moderate', 'weak', 'insufficient_evidence');--> statement-breakpoint
CREATE TABLE "bear_case_claim_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"bear_case_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"argument_index" integer NOT NULL,
	"ref" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bear_case_claim_links_ref_format" CHECK (ref ~ '^C[0-9]{1,4}$'),
	CONSTRAINT "bear_case_claim_links_argument_index" CHECK (argument_index >= 0)
);
--> statement-breakpoint
ALTER TABLE "bear_case_claim_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "bear_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"status" "bear_case_status" DEFAULT 'draft' NOT NULL,
	"format_version" integer NOT NULL,
	"template_version" integer NOT NULL,
	"as_of" date NOT NULL,
	"summary" text NOT NULL,
	"arguments" jsonb NOT NULL,
	"why_the_market_might_be_right" text NOT NULL,
	"verdict" "bear_case_verdict" NOT NULL,
	"produced_by" text NOT NULL,
	"ai_run_id" uuid,
	"file_sha256" text NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bear_cases_number_positive" CHECK (version_number > 0),
	CONSTRAINT "bear_cases_published_at" CHECK ((status = 'published') = (published_at is not null))
);
--> statement-breakpoint
ALTER TABLE "bear_cases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bear_case_claim_links" ADD CONSTRAINT "bear_case_claim_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bear_case_claim_links" ADD CONSTRAINT "bear_case_claim_links_bear_case_id_bear_cases_id_fk" FOREIGN KEY ("bear_case_id") REFERENCES "public"."bear_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bear_case_claim_links" ADD CONSTRAINT "bear_case_claim_links_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bear_cases" ADD CONSTRAINT "bear_cases_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bear_cases" ADD CONSTRAINT "bear_cases_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bear_cases" ADD CONSTRAINT "bear_cases_ai_run_id_ai_runs_id_fk" FOREIGN KEY ("ai_run_id") REFERENCES "public"."ai_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bear_case_claim_links_ref_uq" ON "bear_case_claim_links" USING btree ("bear_case_id","ref");--> statement-breakpoint
CREATE INDEX "bear_case_claim_links_claim_idx" ON "bear_case_claim_links" USING btree ("claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bear_cases_security_number_uq" ON "bear_cases" USING btree ("user_id","security_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "bear_cases_user_file_uq" ON "bear_cases" USING btree ("user_id","file_sha256");--> statement-breakpoint
CREATE INDEX "bear_cases_user_security_idx" ON "bear_cases" USING btree ("user_id","security_id","status");--> statement-breakpoint
CREATE POLICY "bear_case_claim_links_select_own" ON "bear_case_claim_links" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("bear_case_claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_case_claim_links_insert_own" ON "bear_case_claim_links" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("bear_case_claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_case_claim_links_update_own" ON "bear_case_claim_links" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("bear_case_claim_links"."user_id" = (select auth.uid())) WITH CHECK ("bear_case_claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_case_claim_links_delete_own" ON "bear_case_claim_links" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("bear_case_claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_cases_select_own" ON "bear_cases" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("bear_cases"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_cases_insert_own" ON "bear_cases" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("bear_cases"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_cases_update_own" ON "bear_cases" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("bear_cases"."user_id" = (select auth.uid())) WITH CHECK ("bear_cases"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "bear_cases_delete_own" ON "bear_cases" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("bear_cases"."user_id" = (select auth.uid()));
--> statement-breakpoint
-- Bear case rules (issue #195): a published bear case is immutable and cannot be
-- deleted; its claim links cannot change; the claims it cites keep their
-- wording, category and source (their status may still change).
CREATE OR REPLACE FUNCTION public.bear_cases_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'published' THEN
      RAISE EXCEPTION 'bear case % is published and cannot be deleted', OLD.id;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.ai_run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ai_runs a WHERE a.id = NEW.ai_run_id AND a.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'AI run % does not belong to the bear case''s user', NEW.ai_run_id;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'published' AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    RAISE EXCEPTION 'bear case % is published and cannot be changed; import a new one instead', OLD.id;
  END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.security_id <> OLD.security_id OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id THEN
    RAISE EXCEPTION 'bear case % cannot move to another user, security or AI run', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bear_cases_guard BEFORE INSERT OR UPDATE OR DELETE ON public.bear_cases FOR EACH ROW EXECUTE FUNCTION public.bear_cases_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.bear_case_claim_links_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  row_case uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.bear_case_id ELSE NEW.bear_case_id END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'bear case claim links cannot be changed; delete and add instead';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bear_cases b WHERE b.id = row_case AND b.status = 'published') THEN
    RAISE EXCEPTION 'bear case % is published; its claim links cannot be changed', row_case;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bear_cases b WHERE b.id = NEW.bear_case_id AND b.user_id = NEW.user_id)
     OR NOT EXISTS (SELECT 1 FROM public.claims c WHERE c.id = NEW.claim_id AND c.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'bear case claim link must join a bear case and a claim of the same user';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER bear_case_claim_links_guard BEFORE INSERT OR UPDATE OR DELETE ON public.bear_case_claim_links FOR EACH ROW EXECUTE FUNCTION public.bear_case_claim_links_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claims_bear_case_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (NEW.text, NEW.category, NEW.source_id, NEW.excerpt, NEW.page, NEW.period, NEW.security_id, NEW.user_id)
       IS DISTINCT FROM (OLD.text, OLD.category, OLD.source_id, OLD.excerpt, OLD.page, OLD.period, OLD.security_id, OLD.user_id)
     AND EXISTS (
       SELECT 1 FROM public.bear_case_claim_links l JOIN public.bear_cases b ON b.id = l.bear_case_id
       WHERE l.claim_id = OLD.id AND b.status = 'published'
     ) THEN
    RAISE EXCEPTION 'claim % is cited by a published bear case; only its status may change', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER claims_bear_case_guard BEFORE UPDATE ON public.claims FOR EACH ROW EXECUTE FUNCTION public.claims_bear_case_guard();
--> statement-breakpoint
CREATE TRIGGER bear_cases_set_updated_at BEFORE UPDATE ON public.bear_cases FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
