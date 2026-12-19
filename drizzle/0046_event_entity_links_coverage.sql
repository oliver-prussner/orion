CREATE TYPE "public"."coverage_tier" AS ENUM('universe', 'monitored', 'covered');--> statement-breakpoint
CREATE TABLE "coverage_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"tier" "coverage_tier" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coverage_tiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "event_links" ALTER COLUMN "security_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "event_links" ADD COLUMN "entity_id" uuid;--> statement-breakpoint
ALTER TABLE "coverage_tiers" ADD CONSTRAINT "coverage_tiers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coverage_tiers" ADD CONSTRAINT "coverage_tiers_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coverage_tiers_user_security_uq" ON "coverage_tiers" USING btree ("user_id","security_id");--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_links_event_entity_uq" ON "event_links" USING btree ("event_id","entity_id");--> statement-breakpoint
CREATE INDEX "event_links_entity_idx" ON "event_links" USING btree ("entity_id");--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_one_target" CHECK ((security_id is null) <> (entity_id is null));--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_entity_owned" CHECK (entity_id is null or user_id is not null);--> statement-breakpoint
CREATE POLICY "coverage_tiers_select_own" ON "coverage_tiers" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("coverage_tiers"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coverage_tiers_insert_own" ON "coverage_tiers" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("coverage_tiers"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coverage_tiers_update_own" ON "coverage_tiers" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("coverage_tiers"."user_id" = (select auth.uid())) WITH CHECK ("coverage_tiers"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coverage_tiers_delete_own" ON "coverage_tiers" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("coverage_tiers"."user_id" = (select auth.uid()));
--> statement-breakpoint
-- Entity links belong to the entity's owner (issue #253).
CREATE OR REPLACE FUNCTION public.event_links_entity_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.entity_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.entities e WHERE e.id = NEW.entity_id AND e.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'An event can only be linked to an entity of the same user';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER event_links_entity_owner BEFORE INSERT ON public.event_links FOR EACH ROW EXECUTE FUNCTION public.event_links_entity_owner();
--> statement-breakpoint
-- Investment policy versions are a permanent record (review T7): a change is a new version.
CREATE TRIGGER investment_policy_versions_permanent BEFORE UPDATE OR DELETE ON public.investment_policy_versions FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
--> statement-breakpoint
CREATE TRIGGER coverage_tiers_set_updated_at BEFORE UPDATE ON public.coverage_tiers FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
