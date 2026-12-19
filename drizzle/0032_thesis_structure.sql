CREATE TYPE "public"."thesis_check_status" AS ENUM('pass', 'fail', 'unknown');--> statement-breakpoint
CREATE TABLE "thesis_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"thesis_id" uuid NOT NULL,
	"indicator_key" text NOT NULL,
	"status" "thesis_check_status" NOT NULL,
	"value" numeric,
	"period" text,
	"source" text NOT NULL,
	"note" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "thesis_checks_source" CHECK (source in ('statements', 'prices', 'manual')),
	CONSTRAINT "thesis_checks_note_length" CHECK (note is null or char_length(note) <= 2000)
);
--> statement-breakpoint
ALTER TABLE "thesis_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "theses" ADD COLUMN "pillars" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "theses" ADD COLUMN "sell_conditions" text;--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_thesis_id_theses_id_fk" FOREIGN KEY ("thesis_id") REFERENCES "public"."theses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "thesis_checks_thesis_key_idx" ON "thesis_checks" USING btree ("thesis_id","indicator_key","checked_at");--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_pillars_array" CHECK (jsonb_typeof(pillars) = 'array' and jsonb_array_length(pillars) <= 6);--> statement-breakpoint
CREATE POLICY "thesis_checks_select_own" ON "thesis_checks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("thesis_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "thesis_checks_insert_own" ON "thesis_checks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("thesis_checks"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Thesis checks are a permanent record of each evaluation (issue #191).
CREATE TRIGGER thesis_checks_permanent BEFORE UPDATE OR DELETE ON public.thesis_checks FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
