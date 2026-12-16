CREATE TYPE "public"."research_section_key" AS ENUM('business', 'competitive_advantages', 'management', 'financials', 'industry', 'growth_and_risks', 'why_this_could_fail', 'assessment');--> statement-breakpoint
CREATE TYPE "public"."research_version_status" AS ENUM('draft', 'published');--> statement-breakpoint
CREATE TABLE "claim_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"research_section_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_links_ref_format" CHECK (ref ~ '^C[0-9]{1,4}$')
);
--> statement-breakpoint
ALTER TABLE "claim_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "research_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "research_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "research_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"key" "research_section_key" NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "research_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "research_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"report_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"status" "research_version_status" DEFAULT 'draft' NOT NULL,
	"format_version" integer NOT NULL,
	"template_version" integer NOT NULL,
	"as_of" date NOT NULL,
	"summary" text NOT NULL,
	"assessment" jsonb NOT NULL,
	"produced_by" text NOT NULL,
	"ai_run_id" uuid,
	"file_sha256" text NOT NULL,
	"change_summary" text,
	"published_at" timestamp with time zone,
	"review_due_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_versions_number_positive" CHECK (version_number > 0),
	CONSTRAINT "research_versions_sha256_format" CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "research_versions_published_at" CHECK ((status = 'published') = (published_at is not null)),
	CONSTRAINT "research_versions_change_summary" CHECK (change_summary is null or length(btrim(change_summary)) > 0)
);
--> statement-breakpoint
ALTER TABLE "research_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claim_links" ADD CONSTRAINT "claim_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_links" ADD CONSTRAINT "claim_links_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_links" ADD CONSTRAINT "claim_links_research_section_id_research_sections_id_fk" FOREIGN KEY ("research_section_id") REFERENCES "public"."research_sections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_reports" ADD CONSTRAINT "research_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_reports" ADD CONSTRAINT "research_reports_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_sections" ADD CONSTRAINT "research_sections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_sections" ADD CONSTRAINT "research_sections_version_id_research_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."research_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_versions" ADD CONSTRAINT "research_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_versions" ADD CONSTRAINT "research_versions_report_id_research_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."research_reports"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_versions" ADD CONSTRAINT "research_versions_ai_run_id_ai_runs_id_fk" FOREIGN KEY ("ai_run_id") REFERENCES "public"."ai_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_links_section_ref_uq" ON "claim_links" USING btree ("research_section_id","ref");--> statement-breakpoint
CREATE INDEX "claim_links_claim_idx" ON "claim_links" USING btree ("claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_reports_user_security_uq" ON "research_reports" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_sections_version_key_uq" ON "research_sections" USING btree ("version_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "research_versions_report_number_uq" ON "research_versions" USING btree ("report_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "research_versions_user_file_uq" ON "research_versions" USING btree ("user_id","file_sha256");--> statement-breakpoint
CREATE INDEX "research_versions_user_status_idx" ON "research_versions" USING btree ("user_id","status");--> statement-breakpoint
CREATE POLICY "claim_links_select_own" ON "claim_links" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_links_insert_own" ON "claim_links" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_links_update_own" ON "claim_links" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("claim_links"."user_id" = (select auth.uid())) WITH CHECK ("claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claim_links_delete_own" ON "claim_links" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("claim_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_reports_select_own" ON "research_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_reports_insert_own" ON "research_reports" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_reports_update_own" ON "research_reports" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("research_reports"."user_id" = (select auth.uid())) WITH CHECK ("research_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_reports_delete_own" ON "research_reports" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("research_reports"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_sections_select_own" ON "research_sections" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_sections"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_sections_insert_own" ON "research_sections" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_sections"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_sections_update_own" ON "research_sections" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("research_sections"."user_id" = (select auth.uid())) WITH CHECK ("research_sections"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_sections_delete_own" ON "research_sections" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("research_sections"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_versions_select_own" ON "research_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_versions_insert_own" ON "research_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_versions_update_own" ON "research_versions" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("research_versions"."user_id" = (select auth.uid())) WITH CHECK ("research_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_versions_delete_own" ON "research_versions" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("research_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Research store rules (D-016): a published research version is immutable.
-- Only its review date may change. Its sections and claim links cannot be
-- added, changed or removed, and the claims it cites keep their wording,
-- category and source (their status may still be marked outdated or conflicting).
CREATE OR REPLACE FUNCTION public.research_versions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'published' THEN
      RAISE EXCEPTION 'research version % is published and cannot be deleted', OLD.id;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.research_reports r WHERE r.id = NEW.report_id AND r.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'research report % does not belong to the version''s user', NEW.report_id;
    END IF;
    IF NEW.ai_run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ai_runs a WHERE a.id = NEW.ai_run_id AND a.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'AI run % does not belong to the version''s user', NEW.ai_run_id;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status = 'published' AND (to_jsonb(NEW) - 'review_due_on' - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'review_due_on' - 'updated_at') THEN
    RAISE EXCEPTION 'research version % is published and cannot be changed; import a new version instead', OLD.id;
  END IF;
  IF NEW.report_id <> OLD.report_id OR NEW.user_id <> OLD.user_id OR NEW.ai_run_id IS DISTINCT FROM OLD.ai_run_id THEN
    RAISE EXCEPTION 'research version % cannot move to another report, user or AI run', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER research_versions_guard BEFORE INSERT OR UPDATE OR DELETE ON public.research_versions FOR EACH ROW EXECUTE FUNCTION public.research_versions_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.research_sections_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  row_version uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.version_id ELSE NEW.version_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM public.research_versions v WHERE v.id = row_version AND v.status = 'published')
     OR (TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM public.research_versions v WHERE v.id = OLD.version_id AND v.status = 'published')) THEN
    RAISE EXCEPTION 'research version % is published; its sections cannot be changed', row_version;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.research_versions v WHERE v.id = NEW.version_id AND v.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'research version % does not belong to the section''s user', NEW.version_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER research_sections_guard BEFORE INSERT OR UPDATE OR DELETE ON public.research_sections FOR EACH ROW EXECUTE FUNCTION public.research_sections_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claim_links_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  row_section uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.research_section_id ELSE NEW.research_section_id END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'claim links cannot be changed; delete and add instead';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.research_sections s JOIN public.research_versions v ON v.id = s.version_id
    WHERE s.id = row_section AND v.status = 'published'
  ) THEN
    RAISE EXCEPTION 'research section % belongs to a published version; its claim links cannot be changed', row_section;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.research_sections s WHERE s.id = NEW.research_section_id AND s.user_id = NEW.user_id)
     OR NOT EXISTS (SELECT 1 FROM public.claims c WHERE c.id = NEW.claim_id AND c.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'claim link must join a section and a claim of the same user';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER claim_links_guard BEFORE INSERT OR UPDATE OR DELETE ON public.claim_links FOR EACH ROW EXECUTE FUNCTION public.claim_links_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.claims_published_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF (NEW.text, NEW.category, NEW.source_id, NEW.excerpt, NEW.page, NEW.period, NEW.security_id, NEW.user_id)
       IS DISTINCT FROM (OLD.text, OLD.category, OLD.source_id, OLD.excerpt, OLD.page, OLD.period, OLD.security_id, OLD.user_id)
     AND EXISTS (
       SELECT 1 FROM public.claim_links l
       JOIN public.research_sections s ON s.id = l.research_section_id
       JOIN public.research_versions v ON v.id = s.version_id
       WHERE l.claim_id = OLD.id AND v.status = 'published'
     ) THEN
    RAISE EXCEPTION 'claim % is cited by published research; only its status may change', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER claims_published_guard BEFORE UPDATE ON public.claims FOR EACH ROW EXECUTE FUNCTION public.claims_published_guard();
--> statement-breakpoint
CREATE TRIGGER research_reports_set_updated_at BEFORE UPDATE ON public.research_reports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER research_versions_set_updated_at BEFORE UPDATE ON public.research_versions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER research_sections_set_updated_at BEFORE UPDATE ON public.research_sections FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- US exchanges, so research on US companies can be matched to the security master.
INSERT INTO "exchanges" ("code", "mic", "name", "country", "currency", "time_zone")
VALUES ('NASDAQ', 'XNAS', 'Nasdaq', 'US', 'USD', 'America/New_York'),
       ('NYSE', 'XNYS', 'New York Stock Exchange', 'US', 'USD', 'America/New_York')
ON CONFLICT ("code") DO NOTHING;
