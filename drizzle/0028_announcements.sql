CREATE TYPE "public"."announcement_category" AS ENUM('results', 'periodic_report', 'dividend', 'capital', 'takeover', 'guidance', 'governance', 'other');--> statement-breakpoint
ALTER TYPE "public"."automation_kind" ADD VALUE 'announcements';--> statement-breakpoint
CREATE TABLE "announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"security_id" uuid NOT NULL,
	"published_date" date NOT NULL,
	"headline" text NOT NULL,
	"category" "announcement_category" NOT NULL,
	"price_sensitive" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"source_description" text,
	"url" text,
	"external_id" text,
	"form_type" text,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcements_headline_length" CHECK (char_length(btrim(headline)) between 1 and 300),
	CONSTRAINT "announcements_url_https" CHECK (url is null or url ~ '^https://'),
	CONSTRAINT "announcements_manual_owned" CHECK ((source = 'manual') = (user_id is not null)),
	CONSTRAINT "announcements_manual_source" CHECK (source <> 'manual' or char_length(btrim(coalesce(source_description, ''))) between 1 and 500),
	CONSTRAINT "announcements_provider_id" CHECK (source = 'manual' or external_id is not null)
);
--> statement-breakpoint
ALTER TABLE "announcements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "announcements_security_date_idx" ON "announcements" USING btree ("security_id","published_date");--> statement-breakpoint
CREATE UNIQUE INDEX "announcements_source_external_id" ON "announcements" USING btree ("source","external_id") WHERE external_id is not null;--> statement-breakpoint
CREATE POLICY "announcements_select_readable" ON "announcements" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("announcements"."user_id" is null or "announcements"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "announcements_insert_own" ON "announcements" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("announcements"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "announcements_update_own" ON "announcements" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("announcements"."user_id" = (select auth.uid())) WITH CHECK ("announcements"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "announcements_delete_own" ON "announcements" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("announcements"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER announcements_set_updated_at BEFORE UPDATE ON public.announcements FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
