CREATE TABLE "comparables_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"as_of" date NOT NULL,
	"currency" char(3) NOT NULL,
	"low_value_per_share" numeric NOT NULL,
	"mid_value_per_share" numeric NOT NULL,
	"high_value_per_share" numeric NOT NULL,
	"multiples_used" integer NOT NULL,
	"inputs" jsonb NOT NULL,
	"outputs" jsonb NOT NULL,
	"notes" text,
	"change_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comparables_versions_number_positive" CHECK (version_number > 0),
	CONSTRAINT "comparables_versions_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "comparables_versions_range" CHECK (low_value_per_share <= mid_value_per_share and mid_value_per_share <= high_value_per_share),
	CONSTRAINT "comparables_versions_multiples_used" CHECK (multiples_used between 1 and 6),
	CONSTRAINT "comparables_versions_notes_length" CHECK (notes is null or char_length(notes) <= 5000),
	CONSTRAINT "comparables_versions_change_summary" CHECK (version_number = 1 or (change_summary is not null and length(btrim(change_summary)) > 0))
);
--> statement-breakpoint
ALTER TABLE "comparables_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "comparables_versions" ADD CONSTRAINT "comparables_versions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comparables_versions" ADD CONSTRAINT "comparables_versions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "comparables_versions_user_security_number_uq" ON "comparables_versions" USING btree ("user_id","security_id","version_number");--> statement-breakpoint
CREATE POLICY "comparables_versions_select_own" ON "comparables_versions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("comparables_versions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "comparables_versions_insert_own" ON "comparables_versions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("comparables_versions"."user_id" = (select auth.uid()));
--> statement-breakpoint
-- Comparables versions are immutable like DCF versions: a correction is a new version.
CREATE TRIGGER comparables_versions_immutable BEFORE UPDATE OR DELETE ON public.comparables_versions FOR EACH ROW EXECUTE FUNCTION public.valuation_immutable_guard();
