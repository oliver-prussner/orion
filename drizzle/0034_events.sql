CREATE TYPE "public"."event_category" AS ENUM('results', 'periodic_report', 'dividend', 'capital', 'takeover', 'guidance', 'governance', 'ownership', 'other');--> statement-breakpoint
CREATE TYPE "public"."event_kind" AS ENUM('announcement', 'filing', 'insider_trade', 'short_position', 'macro_release', 'shared_link');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('active', 'withdrawn');--> statement-breakpoint
ALTER TYPE "public"."automation_kind" ADD VALUE 'events';--> statement-breakpoint
CREATE TABLE "event_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"user_id" uuid,
	"security_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"kind" "event_kind" NOT NULL,
	"category" "event_category" DEFAULT 'other' NOT NULL,
	"occurred_on" date NOT NULL,
	"published_at" timestamp with time zone,
	"retrieved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"materiality" "materiality" DEFAULT 'notable' NOT NULL,
	"status" "event_status" DEFAULT 'active' NOT NULL,
	"source" text NOT NULL,
	"source_description" text,
	"url" text,
	"external_id" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "events_title_length" CHECK (char_length(btrim(title)) between 1 and 300),
	CONSTRAINT "events_url_https" CHECK (url is null or url ~ '^https://'),
	CONSTRAINT "events_manual_owned" CHECK ((source = 'manual') = (user_id is not null)),
	CONSTRAINT "events_manual_source" CHECK (source <> 'manual' or char_length(btrim(coalesce(source_description, ''))) between 1 and 500),
	CONSTRAINT "events_provider_id" CHECK (source = 'manual' or external_id is not null)
);
--> statement-breakpoint
ALTER TABLE "events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_links" ADD CONSTRAINT "event_links_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_links_event_security_uq" ON "event_links" USING btree ("event_id","security_id");--> statement-breakpoint
CREATE INDEX "event_links_security_idx" ON "event_links" USING btree ("security_id");--> statement-breakpoint
CREATE INDEX "events_occurred_idx" ON "events" USING btree ("occurred_on");--> statement-breakpoint
CREATE UNIQUE INDEX "events_source_external_id" ON "events" USING btree ("source","external_id") WHERE external_id is not null;--> statement-breakpoint
CREATE POLICY "event_links_select_readable" ON "event_links" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("event_links"."user_id" is null or "event_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "event_links_insert_own" ON "event_links" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("event_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "event_links_delete_own" ON "event_links" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("event_links"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "events_select_readable" ON "events" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("events"."user_id" is null or "events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "events_insert_own" ON "events" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("events"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "events_delete_own" ON "events" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("events"."user_id" = (select auth.uid()));