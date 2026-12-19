CREATE TYPE "public"."promise_kind" AS ENUM('guidance', 'milestone');--> statement-breakpoint
CREATE TYPE "public"."promise_outcome" AS ENUM('delivered', 'partly', 'missed');--> statement-breakpoint
CREATE TABLE "management_promises" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" "promise_kind" NOT NULL,
	"statement" text NOT NULL,
	"made_on" date NOT NULL,
	"due_by" date NOT NULL,
	"source_description" text NOT NULL,
	"source_url" text,
	"event_id" uuid,
	"outcome" "promise_outcome",
	"resolved_on" date,
	"resolution_note" text,
	"resolution_source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "management_promises_statement_length" CHECK (char_length(btrim(statement)) between 1 and 500),
	CONSTRAINT "management_promises_source_length" CHECK (char_length(btrim(source_description)) between 1 and 500),
	CONSTRAINT "management_promises_source_url" CHECK (source_url is null or source_url ~ '^https://'),
	CONSTRAINT "management_promises_dates" CHECK (due_by >= made_on),
	CONSTRAINT "management_promises_resolved" CHECK ((outcome is null) = (resolved_on is null) and (outcome is null) = (resolution_source is null)),
	CONSTRAINT "management_promises_resolution_source" CHECK (resolution_source is null or char_length(btrim(resolution_source)) between 1 and 500),
	CONSTRAINT "management_promises_note_length" CHECK (resolution_note is null or char_length(resolution_note) <= 1000)
);
--> statement-breakpoint
ALTER TABLE "management_promises" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "thesis_checks" DROP CONSTRAINT "thesis_checks_source";--> statement-breakpoint
ALTER TABLE "management_promises" ADD CONSTRAINT "management_promises_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "management_promises" ADD CONSTRAINT "management_promises_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "management_promises" ADD CONSTRAINT "management_promises_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "management_promises_user_security_idx" ON "management_promises" USING btree ("user_id","security_id");--> statement-breakpoint
ALTER TABLE "thesis_checks" ADD CONSTRAINT "thesis_checks_source" CHECK (source in ('statements', 'prices', 'events', 'ledger', 'manual'));--> statement-breakpoint
CREATE POLICY "management_promises_select_own" ON "management_promises" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("management_promises"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "management_promises_insert_own" ON "management_promises" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("management_promises"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "management_promises_update_own" ON "management_promises" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("management_promises"."user_id" = (select auth.uid())) WITH CHECK ("management_promises"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "management_promises_delete_own" ON "management_promises" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("management_promises"."user_id" = (select auth.uid()));--> statement-breakpoint
-- A promise's outcome is recorded once (issue #254): after that the row is fixed, and before it only the outcome can be added.
CREATE OR REPLACE FUNCTION public.management_promises_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.outcome IS NOT NULL THEN
    RAISE EXCEPTION 'A resolved management promise is a permanent record and cannot be changed or deleted';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.user_id, NEW.security_id, NEW.kind, NEW.statement, NEW.made_on, NEW.due_by, NEW.source_description, NEW.source_url, NEW.event_id)
     IS DISTINCT FROM (OLD.user_id, OLD.security_id, OLD.kind, OLD.statement, OLD.made_on, OLD.due_by, OLD.source_description, OLD.source_url, OLD.event_id) THEN
    RAISE EXCEPTION 'Only the outcome of a management promise can be recorded; enter a corrected promise instead';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER management_promises_guard BEFORE UPDATE OR DELETE ON public.management_promises FOR EACH ROW EXECUTE FUNCTION public.management_promises_guard();
--> statement-breakpoint
CREATE TRIGGER management_promises_set_updated_at BEFORE UPDATE ON public.management_promises FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
