CREATE TABLE "peer_set_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"peer_set_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "peer_set_members_reason_length" CHECK (char_length(btrim(reason)) between 1 and 300),
	CONSTRAINT "peer_set_members_position_range" CHECK (position between 0 and 19)
);
--> statement-breakpoint
ALTER TABLE "peer_set_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "peer_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "peer_sets_notes_length" CHECK (notes is null or char_length(notes) <= 1000)
);
--> statement-breakpoint
ALTER TABLE "peer_sets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "peer_set_members" ADD CONSTRAINT "peer_set_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peer_set_members" ADD CONSTRAINT "peer_set_members_peer_set_id_peer_sets_id_fk" FOREIGN KEY ("peer_set_id") REFERENCES "public"."peer_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peer_set_members" ADD CONSTRAINT "peer_set_members_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peer_sets" ADD CONSTRAINT "peer_sets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "peer_sets" ADD CONSTRAINT "peer_sets_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "peer_set_members_set_security_uq" ON "peer_set_members" USING btree ("peer_set_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "peer_set_members_set_position_uq" ON "peer_set_members" USING btree ("peer_set_id","position");--> statement-breakpoint
CREATE INDEX "peer_set_members_user_security_idx" ON "peer_set_members" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "peer_sets_user_security_uq" ON "peer_sets" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE POLICY "peer_set_members_select_own" ON "peer_set_members" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("peer_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_set_members_insert_own" ON "peer_set_members" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("peer_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_set_members_update_own" ON "peer_set_members" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("peer_set_members"."user_id" = (select auth.uid())) WITH CHECK ("peer_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_set_members_delete_own" ON "peer_set_members" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("peer_set_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_sets_select_own" ON "peer_sets" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("peer_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_sets_insert_own" ON "peer_sets" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("peer_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_sets_update_own" ON "peer_sets" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("peer_sets"."user_id" = (select auth.uid())) WITH CHECK ("peer_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "peer_sets_delete_own" ON "peer_sets" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("peer_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER peer_sets_set_updated_at BEFORE UPDATE ON public.peer_sets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER peer_set_members_set_updated_at BEFORE UPDATE ON public.peer_set_members FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- A peer must belong to the same user as its peer set, and cannot be the company itself.
CREATE OR REPLACE FUNCTION public.peer_set_members_check() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  subject uuid;
BEGIN
  SELECT s.security_id INTO subject FROM public.peer_sets s WHERE s.id = NEW.peer_set_id AND s.user_id = NEW.user_id;
  IF subject IS NULL THEN
    RAISE EXCEPTION 'peer set % does not belong to the member''s user', NEW.peer_set_id;
  END IF;
  IF subject = NEW.security_id THEN
    RAISE EXCEPTION 'a company cannot be its own peer';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER peer_set_members_check BEFORE INSERT OR UPDATE ON public.peer_set_members FOR EACH ROW EXECUTE FUNCTION public.peer_set_members_check();
