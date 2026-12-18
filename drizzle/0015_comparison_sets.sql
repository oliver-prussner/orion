CREATE TABLE "comparison_set_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"comparison_set_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comparison_set_members_position_range" CHECK (position between 0 and 9)
);
--> statement-breakpoint
ALTER TABLE "comparison_set_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "comparison_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"purpose" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comparison_sets_name_length" CHECK (char_length(btrim(name)) between 1 and 80),
	CONSTRAINT "comparison_sets_purpose_length" CHECK (purpose is null or char_length(purpose) <= 500)
);
--> statement-breakpoint
ALTER TABLE "comparison_sets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "comparison_set_members" ADD CONSTRAINT "comparison_set_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparison_set_members" ADD CONSTRAINT "comparison_set_members_comparison_set_id_comparison_sets_id_fk" FOREIGN KEY ("comparison_set_id") REFERENCES "public"."comparison_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparison_set_members" ADD CONSTRAINT "comparison_set_members_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparison_sets" ADD CONSTRAINT "comparison_sets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "comparison_set_members_set_security_uq" ON "comparison_set_members" USING btree ("comparison_set_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "comparison_set_members_set_position_uq" ON "comparison_set_members" USING btree ("comparison_set_id","position");--> statement-breakpoint
CREATE INDEX "comparison_set_members_user_security_idx" ON "comparison_set_members" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "comparison_sets_user_name_uq" ON "comparison_sets" USING btree ("user_id","name");--> statement-breakpoint
CREATE POLICY "comparison_set_members_select_own" ON "comparison_set_members" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("comparison_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_set_members_insert_own" ON "comparison_set_members" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("comparison_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_set_members_update_own" ON "comparison_set_members" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("comparison_set_members"."user_id" = (select auth.uid())) WITH CHECK ("comparison_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_set_members_delete_own" ON "comparison_set_members" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("comparison_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_sets_select_own" ON "comparison_sets" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("comparison_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_sets_insert_own" ON "comparison_sets" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("comparison_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_sets_update_own" ON "comparison_sets" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("comparison_sets"."user_id" = (select auth.uid())) WITH CHECK ("comparison_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparison_sets_delete_own" ON "comparison_sets" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("comparison_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER comparison_sets_set_updated_at BEFORE UPDATE ON public.comparison_sets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER comparison_set_members_set_updated_at BEFORE UPDATE ON public.comparison_set_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- A member must belong to the same user as its comparison set.
CREATE OR REPLACE FUNCTION public.comparison_set_members_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.comparison_sets s WHERE s.id = NEW.comparison_set_id AND s.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'comparison set % does not belong to the member''s user', NEW.comparison_set_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER comparison_set_members_same_user BEFORE INSERT OR UPDATE ON public.comparison_set_members FOR EACH ROW EXECUTE FUNCTION public.comparison_set_members_same_user();
