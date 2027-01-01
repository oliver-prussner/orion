CREATE TYPE "public"."research_outcome" AS ENUM('advance', 'park', 'reject');--> statement-breakpoint
CREATE TYPE "public"."research_run_kind" AS ENUM('daily', 'deep', 'bear_case', 'weekly_review');--> statement-breakpoint
CREATE TYPE "public"."research_stage" AS ENUM('discovery', 'screen', 'assessment', 'deep');--> statement-breakpoint
CREATE TABLE "research_leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"exchange_code" text NOT NULL,
	"ticker" text NOT NULL,
	"company_name" text NOT NULL,
	"stage" "research_stage" NOT NULL,
	"outcome" "research_outcome" NOT NULL,
	"recorded_on" date NOT NULL,
	"source" text NOT NULL,
	"what_happened" text NOT NULL,
	"event_on" date,
	"evidence_url" text,
	"scores" jsonb,
	"priority" smallint,
	"act_by" date,
	"reason" text NOT NULL,
	"risk" text,
	"reopen_when" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_leads_priority" CHECK ((priority is null) = (scores is null) and (priority is null or priority between 0 and 100)),
	CONSTRAINT "research_leads_reason_length" CHECK (char_length(btrim(reason)) between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "research_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "research_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "research_run_kind" NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"session_id" text,
	"summary" text NOT NULL,
	"repeats" integer DEFAULT 0 NOT NULL,
	"stage_tokens" jsonb,
	"best_source" text,
	"wasted" text,
	"missed" text,
	"lesson" text,
	"change" text,
	"tokens" bigint,
	"cost_usd" numeric,
	CONSTRAINT "research_runs_times" CHECK (finished_at >= started_at),
	CONSTRAINT "research_runs_usage" CHECK ((tokens is null) = (cost_usd is null) and (tokens is null or (tokens >= 0 and cost_usd >= 0)) and repeats >= 0)
);
--> statement-breakpoint
ALTER TABLE "research_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "research_leads" ADD CONSTRAINT "research_leads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_runs" ADD CONSTRAINT "research_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "research_leads_user_listing_idx" ON "research_leads" USING btree ("user_id","exchange_code","ticker","created_at");--> statement-breakpoint
CREATE INDEX "research_runs_user_started_idx" ON "research_runs" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE POLICY "research_leads_select_own" ON "research_leads" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_leads"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_leads_insert_own" ON "research_leads" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_leads"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_runs_select_own" ON "research_runs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("research_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_runs_insert_own" ON "research_runs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("research_runs"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "research_runs_update_own" ON "research_runs" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("research_runs"."user_id" = (select auth.uid())) WITH CHECK ("research_runs"."user_id" = (select auth.uid()));