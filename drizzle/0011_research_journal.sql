CREATE TYPE "public"."decision_action" AS ENUM('buy', 'sell', 'hold', 'watch', 'pass');--> statement-breakpoint
CREATE TABLE "investment_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"action" "decision_action" NOT NULL,
	"decided_on" date NOT NULL,
	"reasons" text NOT NULL,
	"research_version_id" uuid,
	"thesis_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "investment_decisions_reasons_not_blank" CHECK (length(btrim(reasons)) > 0)
);
--> statement-breakpoint
ALTER TABLE "investment_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "research_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"research_version_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_notes_body_not_blank" CHECK (length(btrim(body)) > 0)
);
--> statement-breakpoint
ALTER TABLE "research_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "theses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"statement" text NOT NULL,
	"would_change_my_mind" text NOT NULL,
	"research_version_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "theses_version_positive" CHECK (version_number > 0),
	CONSTRAINT "theses_text_not_blank" CHECK (length(btrim(statement)) > 0 and length(btrim(would_change_my_mind)) > 0)
);
--> statement-breakpoint
ALTER TABLE "theses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD CONSTRAINT "investment_decisions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD CONSTRAINT "investment_decisions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD CONSTRAINT "investment_decisions_research_version_id_research_versions_id_fk" FOREIGN KEY ("research_version_id") REFERENCES "public"."research_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investment_decisions" ADD CONSTRAINT "investment_decisions_thesis_id_theses_id_fk" FOREIGN KEY ("thesis_id") REFERENCES "public"."theses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_notes" ADD CONSTRAINT "research_notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_notes" ADD CONSTRAINT "research_notes_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_notes" ADD CONSTRAINT "research_notes_research_version_id_research_versions_id_fk" FOREIGN KEY ("research_version_id") REFERENCES "public"."research_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_research_version_id_research_versions_id_fk" FOREIGN KEY ("research_version_id") REFERENCES "public"."research_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "investment_decisions_user_security_idx" ON "investment_decisions" USING btree ("user_id","security_id","decided_on");--> statement-breakpoint
CREATE INDEX "research_notes_user_security_idx" ON "research_notes" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "theses_user_security_version_uq" ON "theses" USING btree ("user_id","security_id","version_number");--> statement-breakpoint
CREATE POLICY "investment_decisions_select_own" ON "investment_decisions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("investment_decisions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "investment_decisions_insert_own" ON "investment_decisions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("investment_decisions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "investment_decisions_update_own" ON "investment_decisions" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("investment_decisions"."user_id" = (select auth.uid())) WITH CHECK ("investment_decisions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "investment_decisions_delete_own" ON "investment_decisions" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("investment_decisions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_notes_select_own" ON "research_notes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_notes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_notes_insert_own" ON "research_notes" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_notes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_notes_update_own" ON "research_notes" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("research_notes"."user_id" = (select auth.uid())) WITH CHECK ("research_notes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_notes_delete_own" ON "research_notes" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("research_notes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "theses_select_own" ON "theses" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("theses"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "theses_insert_own" ON "theses" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("theses"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "theses_update_own" ON "theses" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("theses"."user_id" = (select auth.uid())) WITH CHECK ("theses"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "theses_delete_own" ON "theses" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("theses"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Theses and investment decisions are a permanent record (PRODUCT_SPEC §11, §13):
-- never changed or deleted. Linked research, theses and decisions must be the
-- same user's, and research a thesis or decision relies on must be published.
CREATE OR REPLACE FUNCTION public.permanent_record_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION '% rows are a permanent record and cannot be changed or deleted', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER theses_permanent BEFORE UPDATE OR DELETE ON public.theses FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
--> statement-breakpoint
CREATE TRIGGER investment_decisions_permanent BEFORE UPDATE OR DELETE ON public.investment_decisions FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.research_links_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  link jsonb := to_jsonb(NEW);
BEGIN
  IF link->>'research_version_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.research_versions v JOIN public.research_reports r ON r.id = v.report_id
    WHERE v.id = (link->>'research_version_id')::uuid AND v.user_id = NEW.user_id AND r.security_id = NEW.security_id
  ) THEN
    RAISE EXCEPTION 'research version % is not this user''s research on this security', link->>'research_version_id';
  END IF;
  IF TG_TABLE_NAME IN ('theses', 'investment_decisions') AND link->>'research_version_id' IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.research_versions v WHERE v.id = (link->>'research_version_id')::uuid AND v.status = 'published'
  ) THEN
    RAISE EXCEPTION 'theses and decisions can only rely on published research';
  END IF;
  IF TG_TABLE_NAME = 'investment_decisions' THEN
    IF link->>'thesis_id' IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.theses t WHERE t.id = (link->>'thesis_id')::uuid AND t.user_id = NEW.user_id AND t.security_id = NEW.security_id
    ) THEN
      RAISE EXCEPTION 'thesis % is not this user''s thesis on this security', link->>'thesis_id';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER theses_same_user BEFORE INSERT ON public.theses FOR EACH ROW EXECUTE FUNCTION public.research_links_same_user();
--> statement-breakpoint
CREATE TRIGGER research_notes_same_user BEFORE INSERT OR UPDATE ON public.research_notes FOR EACH ROW EXECUTE FUNCTION public.research_links_same_user();
--> statement-breakpoint
CREATE TRIGGER investment_decisions_same_user BEFORE INSERT ON public.investment_decisions FOR EACH ROW EXECUTE FUNCTION public.research_links_same_user();
--> statement-breakpoint
CREATE TRIGGER research_notes_set_updated_at BEFORE UPDATE ON public.research_notes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
