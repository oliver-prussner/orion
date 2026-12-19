CREATE TYPE "public"."score_kind" AS ENUM('quality', 'opportunity');--> statement-breakpoint
CREATE TABLE "score_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" "score_kind" NOT NULL,
	"template_id" text NOT NULL,
	"template_version" integer NOT NULL,
	"as_of" date NOT NULL,
	"total" numeric(5, 1),
	"raw_total" numeric(5, 1) NOT NULL,
	"low" numeric(5, 1) NOT NULL,
	"high" numeric(5, 1) NOT NULL,
	"grade" char(1) NOT NULL,
	"coverage" numeric(5, 4) NOT NULL,
	"strongest" text NOT NULL,
	"weakest" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"pillars" jsonb NOT NULL,
	"missing" jsonb NOT NULL,
	"verdict" jsonb,
	"trigger" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "score_runs_grade" CHECK (grade in ('A', 'B', 'C', 'D')),
	CONSTRAINT "score_runs_total_null_when_d" CHECK ((grade = 'D') = (total is null)),
	CONSTRAINT "score_runs_range" CHECK (low <= raw_total and raw_total <= high and low >= 0 and high <= 100),
	CONSTRAINT "score_runs_coverage" CHECK (coverage between 0 and 1),
	CONSTRAINT "score_runs_verdict_kind" CHECK ((kind = 'opportunity') or (verdict is null)),
	CONSTRAINT "score_runs_template_version" CHECK (template_version >= 1)
);
--> statement-breakpoint
ALTER TABLE "score_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "score_runs" ADD CONSTRAINT "score_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_runs" ADD CONSTRAINT "score_runs_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "score_runs_security_idx" ON "score_runs" USING btree ("user_id","security_id","kind","created_at");--> statement-breakpoint
CREATE POLICY "score_runs_select_own" ON "score_runs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("score_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "score_runs_insert_own" ON "score_runs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("score_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Score runs are a permanent record (D-041): a new run adds a row, old runs are never changed.
CREATE TRIGGER score_runs_permanent BEFORE UPDATE OR DELETE ON public.score_runs FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
