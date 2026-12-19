CREATE TABLE "idea_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"direction" text NOT NULL,
	"reference" text NOT NULL,
	"summary" text NOT NULL,
	"first_available_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idea_signals_direction" CHECK (direction in ('opportunity', 'warning')),
	CONSTRAINT "idea_signals_summary_length" CHECK (char_length(btrim(summary)) between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "idea_signals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "idea_signals" ADD CONSTRAINT "idea_signals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idea_signals" ADD CONSTRAINT "idea_signals_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idea_signals_once_uq" ON "idea_signals" USING btree ("user_id","security_id","kind","reference");--> statement-breakpoint
CREATE POLICY "idea_signals_select_own" ON "idea_signals" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("idea_signals"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "idea_signals_insert_own" ON "idea_signals" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("idea_signals"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER idea_signals_permanent BEFORE UPDATE OR DELETE ON public.idea_signals FOR EACH ROW EXECUTE FUNCTION public.permanent_record_guard();
