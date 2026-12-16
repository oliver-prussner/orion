CREATE TYPE "public"."claim_status" AS ENUM('current', 'outdated', 'conflicting', 'unverified');--> statement-breakpoint
CREATE TYPE "public"."evidence_category" AS ENUM('verified_fact', 'company_reported', 'company_guidance', 'analyst_consensus', 'external_opinion', 'orion_assumption', 'analytical_inference', 'speculation');--> statement-breakpoint
CREATE TYPE "public"."source_type" AS ENUM('annual_report', 'half_year_report', 'quarterly_report', 'financial_statements', 'regulatory_filing', 'company_announcement', 'investor_presentation', 'earnings_call', 'government_publication', 'broker_research', 'news', 'website', 'data_provider', 'other');--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"text" text NOT NULL,
	"category" "evidence_category" NOT NULL,
	"source_id" uuid,
	"excerpt" text,
	"page" integer,
	"period" text,
	"status" "claim_status" DEFAULT 'current' NOT NULL,
	"security_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claims_factual_needs_source" CHECK (source_id is not null or category in ('orion_assumption', 'analytical_inference', 'speculation')),
	CONSTRAINT "claims_text_not_blank" CHECK (length(btrim(text)) > 0),
	CONSTRAINT "claims_page_positive" CHECK (page is null or page > 0)
);
--> statement-breakpoint
ALTER TABLE "claims" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type" "source_type" NOT NULL,
	"title" text NOT NULL,
	"publisher" text NOT NULL,
	"url" text,
	"storage_path" text,
	"content_type" text,
	"byte_size" bigint,
	"content_sha256" text,
	"published_on" date,
	"retrieved_at" timestamp with time zone NOT NULL,
	"period_covered" text,
	"security_id" uuid,
	"licence" "data_licence" DEFAULT 'personal' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sources_location" CHECK (url is not null or storage_path is not null),
	CONSTRAINT "sources_sha256_format" CHECK (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "sources_stored_copy" CHECK (storage_path is null or (content_sha256 is not null and byte_size is not null and content_type is not null))
);
--> statement-breakpoint
ALTER TABLE "sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claims_user_security_idx" ON "claims" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE INDEX "claims_source_idx" ON "claims" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sources_user_content_uq" ON "sources" USING btree ("user_id","content_sha256") WHERE content_sha256 is not null;--> statement-breakpoint
CREATE INDEX "sources_user_security_idx" ON "sources" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE POLICY "claims_select_own" ON "claims" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("claims"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claims_insert_own" ON "claims" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("claims"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claims_update_own" ON "claims" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("claims"."user_id" = (select auth.uid())) WITH CHECK ("claims"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "claims_delete_own" ON "claims" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("claims"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "sources_select_own" ON "sources" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("sources"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "sources_insert_own" ON "sources" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("sources"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "sources_update_own" ON "sources" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("sources"."user_id" = (select auth.uid())) WITH CHECK ("sources"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "sources_delete_own" ON "sources" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("sources"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER sources_set_updated_at BEFORE UPDATE ON public.sources FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER claims_set_updated_at BEFORE UPDATE ON public.claims FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- A claim's source cannot belong to someone else.
CREATE OR REPLACE FUNCTION public.claims_source_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.sources s WHERE s.id = NEW.source_id AND s.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'claim source % does not belong to the claim''s user', NEW.source_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER claims_source_same_user BEFORE INSERT OR UPDATE ON public.claims FOR EACH ROW EXECUTE FUNCTION public.claims_source_same_user();
--> statement-breakpoint
-- Private Supabase Storage bucket for source documents, files under <user_id>/.
-- Skipped where Supabase Storage is absent (local test databases).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('sources', 'sources', false, 26214400, ARRAY['application/pdf', 'text/html', 'text/plain', 'text/csv'])
    ON CONFLICT (id) DO NOTHING;
    EXECUTE $p$CREATE POLICY "sources_bucket_select_own" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'sources' AND (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
    EXECUTE $p$CREATE POLICY "sources_bucket_insert_own" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'sources' AND (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  END IF;
END;
$$;
