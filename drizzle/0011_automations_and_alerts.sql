CREATE TYPE "public"."automation_kind" AS ENUM('price_threshold', 'price_move', 'margin_of_safety', 'portfolio_summary');--> statement-breakpoint
CREATE TYPE "public"."automation_run_status" AS ENUM('running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."automation_schedule" AS ENUM('daily', 'weekdays', 'weekly');--> statement-breakpoint
CREATE TYPE "public"."automation_trigger" AS ENUM('schedule', 'manual');--> statement-breakpoint
CREATE TYPE "public"."materiality" AS ENUM('info', 'notable', 'material');--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"automation_id" uuid,
	"run_id" uuid,
	"security_id" uuid,
	"materiality" "materiality" NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"figures" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"read_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alerts_title_length" CHECK (char_length(title) between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "automation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"automation_id" uuid NOT NULL,
	"job_id" uuid,
	"trigger" "automation_trigger" NOT NULL,
	"run_date" date NOT NULL,
	"status" "automation_run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"results" jsonb,
	"summary" text,
	"error" text,
	"cost_usd" numeric DEFAULT '0' NOT NULL,
	"alerts_raised" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automation_runs_cost" CHECK (cost_usd >= 0),
	CONSTRAINT "automation_runs_finished" CHECK ((status = 'running') = (finished_at is null))
);
--> statement-breakpoint
ALTER TABLE "automation_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "automations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "automation_kind" NOT NULL,
	"security_id" uuid,
	"watchlist_id" uuid,
	"account_id" uuid,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"schedule" "automation_schedule" DEFAULT 'daily' NOT NULL,
	"weekday" smallint,
	"min_materiality" "materiality" DEFAULT 'notable' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "automations_name_length" CHECK (char_length(btrim(name)) between 1 and 80),
	CONSTRAINT "automations_one_target" CHECK (num_nonnulls(security_id, watchlist_id, account_id) <= 1),
	CONSTRAINT "automations_weekday" CHECK ((schedule = 'weekly') = (weekday is not null) and (weekday is null or weekday between 1 and 7))
);
--> statement-breakpoint
ALTER TABLE "automations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_run_id_automation_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."automation_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_automation_id_automations_id_fk" FOREIGN KEY ("automation_id") REFERENCES "public"."automations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_watchlist_id_watchlists_id_fk" FOREIGN KEY ("watchlist_id") REFERENCES "public"."watchlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automations" ADD CONSTRAINT "automations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_user_dedupe_uq" ON "alerts" USING btree ("user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "alerts_user_created_idx" ON "alerts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "automation_runs_automation_idx" ON "automation_runs" USING btree ("automation_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "automation_runs_scheduled_uq" ON "automation_runs" USING btree ("automation_id","run_date") WHERE "automation_runs"."trigger" = 'schedule';--> statement-breakpoint
CREATE INDEX "automations_user_idx" ON "automations" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "alerts_select_own" ON "alerts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("alerts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "alerts_insert_own" ON "alerts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("alerts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "alerts_update_own" ON "alerts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("alerts"."user_id" = (select auth.uid())) WITH CHECK ("alerts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "alerts_delete_own" ON "alerts" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("alerts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automation_runs_select_own" ON "automation_runs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("automation_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automation_runs_insert_own" ON "automation_runs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("automation_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automation_runs_update_own" ON "automation_runs" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("automation_runs"."user_id" = (select auth.uid())) WITH CHECK ("automation_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automation_runs_delete_own" ON "automation_runs" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("automation_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automations_select_own" ON "automations" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("automations"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automations_insert_own" ON "automations" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("automations"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automations_update_own" ON "automations" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("automations"."user_id" = (select auth.uid())) WITH CHECK ("automations"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "automations_delete_own" ON "automations" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("automations"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER automations_set_updated_at BEFORE UPDATE ON public.automations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER automation_runs_set_updated_at BEFORE UPDATE ON public.automation_runs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER alerts_set_updated_at BEFORE UPDATE ON public.alerts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- An automation may only watch the user's own watchlist or account.
CREATE OR REPLACE FUNCTION public.automations_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.watchlist_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.watchlists w WHERE w.id = NEW.watchlist_id AND w.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'watchlist % does not belong to the automation''s user', NEW.watchlist_id;
  END IF;
  IF NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = NEW.account_id AND a.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'account % does not belong to the automation''s user', NEW.account_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER automations_same_user BEFORE INSERT OR UPDATE ON public.automations FOR EACH ROW EXECUTE FUNCTION public.automations_same_user();
--> statement-breakpoint
-- Runs and alerts belong to the same user as their automation and run.
CREATE OR REPLACE FUNCTION public.automation_runs_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.automations a WHERE a.id = NEW.automation_id AND a.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'automation % does not belong to the run''s user', NEW.automation_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER automation_runs_same_user BEFORE INSERT OR UPDATE ON public.automation_runs FOR EACH ROW EXECUTE FUNCTION public.automation_runs_same_user();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.alerts_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.automation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.automations a WHERE a.id = NEW.automation_id AND a.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'automation % does not belong to the alert''s user', NEW.automation_id;
  END IF;
  IF NEW.run_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.automation_runs r WHERE r.id = NEW.run_id AND r.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'run % does not belong to the alert''s user', NEW.run_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER alerts_same_user BEFORE INSERT OR UPDATE ON public.alerts FOR EACH ROW EXECUTE FUNCTION public.alerts_same_user();
