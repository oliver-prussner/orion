CREATE TABLE "security_sectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"sector" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_sectors_sector" CHECK (sector in ('Communication Services', 'Consumer Discretionary', 'Consumer Staples', 'Energy', 'Financials', 'Health Care', 'Industrials', 'Information Technology', 'Materials', 'Real Estate', 'Utilities')),
	CONSTRAINT "security_sectors_source_length" CHECK (char_length(btrim(source)) between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "security_sectors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "security_sectors" ADD CONSTRAINT "security_sectors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_sectors" ADD CONSTRAINT "security_sectors_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_sectors_user_security_uq" ON "security_sectors" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE POLICY "security_sectors_select_own" ON "security_sectors" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("security_sectors"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "security_sectors_insert_own" ON "security_sectors" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("security_sectors"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "security_sectors_update_own" ON "security_sectors" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("security_sectors"."user_id" = (select auth.uid())) WITH CHECK ("security_sectors"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "security_sectors_delete_own" ON "security_sectors" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("security_sectors"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER security_sectors_set_updated_at BEFORE UPDATE ON public.security_sectors FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
