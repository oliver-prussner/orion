CREATE TABLE "research_checklist_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"items" jsonb NOT NULL,
	"change_summary" text NOT NULL,
	"retrospective_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_checklist_versions_number_positive" CHECK (version_number > 0),
	CONSTRAINT "research_checklist_versions_items_array" CHECK (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 50),
	CONSTRAINT "research_checklist_versions_summary" CHECK (length(btrim(change_summary)) > 0 and char_length(change_summary) <= 2000)
);
--> statement-breakpoint
ALTER TABLE "research_checklist_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "research_checklist_versions" ADD CONSTRAINT "research_checklist_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_checklist_versions" ADD CONSTRAINT "research_checklist_versions_retrospective_id_retrospectives_id_fk" FOREIGN KEY ("retrospective_id") REFERENCES "public"."retrospectives"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_checklist_versions_user_number_uq" ON "research_checklist_versions" USING btree ("user_id","version_number");--> statement-breakpoint
CREATE POLICY "research_checklist_versions_select_own" ON "research_checklist_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_checklist_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_checklist_versions_insert_own" ON "research_checklist_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_checklist_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Checklist versions are immutable: a change is a new version (issue #99).
CREATE OR REPLACE FUNCTION public.research_checklist_immutable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'research checklist versions are immutable; save a new version instead';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER research_checklist_versions_immutable BEFORE UPDATE OR DELETE ON public.research_checklist_versions FOR EACH ROW EXECUTE FUNCTION public.research_checklist_immutable_guard();
--> statement-breakpoint
-- The motivating lesson must be the same user's.
CREATE OR REPLACE FUNCTION public.research_checklist_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.retrospective_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.retrospectives r WHERE r.id = NEW.retrospective_id AND r.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'retrospective % is not this user''s', NEW.retrospective_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER research_checklist_same_user BEFORE INSERT ON public.research_checklist_versions FOR EACH ROW EXECUTE FUNCTION public.research_checklist_same_user();
