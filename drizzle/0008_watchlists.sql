CREATE TABLE "watchlist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"watchlist_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watchlist_items_note_length" CHECK (note is null or char_length(note) <= 500)
);
--> statement-breakpoint
ALTER TABLE "watchlist_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "watchlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watchlists_name_length" CHECK (char_length(btrim(name)) between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "watchlists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_watchlist_id_watchlists_id_fk" FOREIGN KEY ("watchlist_id") REFERENCES "public"."watchlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watchlists" ADD CONSTRAINT "watchlists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "watchlist_items_list_security_uq" ON "watchlist_items" USING btree ("watchlist_id","security_id");--> statement-breakpoint
CREATE INDEX "watchlist_items_user_security_idx" ON "watchlist_items" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "watchlists_user_name_uq" ON "watchlists" USING btree ("user_id","name");--> statement-breakpoint
CREATE POLICY "watchlist_items_select_own" ON "watchlist_items" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("watchlist_items"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlist_items_insert_own" ON "watchlist_items" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("watchlist_items"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlist_items_update_own" ON "watchlist_items" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("watchlist_items"."user_id" = (select auth.uid())) WITH CHECK ("watchlist_items"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlist_items_delete_own" ON "watchlist_items" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("watchlist_items"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlists_select_own" ON "watchlists" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("watchlists"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlists_insert_own" ON "watchlists" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("watchlists"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlists_update_own" ON "watchlists" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("watchlists"."user_id" = (select auth.uid())) WITH CHECK ("watchlists"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "watchlists_delete_own" ON "watchlists" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("watchlists"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER watchlists_set_updated_at BEFORE UPDATE ON public.watchlists FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER watchlist_items_set_updated_at BEFORE UPDATE ON public.watchlist_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- A watchlist item must belong to the same user as its watchlist.
CREATE OR REPLACE FUNCTION public.watchlist_items_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.watchlists w WHERE w.id = NEW.watchlist_id AND w.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'watchlist % does not belong to the item''s user', NEW.watchlist_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER watchlist_items_same_user BEFORE INSERT OR UPDATE ON public.watchlist_items FOR EACH ROW EXECUTE FUNCTION public.watchlist_items_same_user();
