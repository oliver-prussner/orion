CREATE TYPE "public"."ai_run_origin" AS ENUM('api', 'manual_import');--> statement-breakpoint
CREATE TYPE "public"."ai_run_status" AS ENUM('succeeded', 'failed', 'invalid_output', 'blocked_by_budget');--> statement-breakpoint
CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"origin" "ai_run_origin" NOT NULL,
	"model" text NOT NULL,
	"prompt_id" text NOT NULL,
	"prompt_version" integer NOT NULL,
	"input_refs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output" jsonb,
	"raw_output" text,
	"status" "ai_run_status" NOT NULL,
	"error" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric DEFAULT '0' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_runs_non_negative" CHECK (cost_usd >= 0 and input_tokens >= 0 and output_tokens >= 0 and cache_write_tokens >= 0 and cache_read_tokens >= 0),
	CONSTRAINT "ai_runs_manual_is_free" CHECK (origin = 'api' or cost_usd = 0)
);
--> statement-breakpoint
ALTER TABLE "ai_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_runs_user_started_idx" ON "ai_runs" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE POLICY "ai_runs_select_own" ON "ai_runs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("ai_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
-- AI runs are a permanent record (ARCHITECTURE §5): no updates or deletes.
CREATE OR REPLACE FUNCTION public.reject_append_only_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ai_runs_append_only BEFORE UPDATE OR DELETE ON public.ai_runs FOR EACH ROW EXECUTE FUNCTION public.reject_append_only_change();
