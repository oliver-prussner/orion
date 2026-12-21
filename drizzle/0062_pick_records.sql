CREATE TABLE "pick_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"week_of" date NOT NULL,
	"rank" integer NOT NULL,
	"security_id" uuid NOT NULL,
	"followed" text NOT NULL,
	"opportunity_score" numeric NOT NULL,
	"action" text NOT NULL,
	"confidence" text NOT NULL,
	"price" numeric NOT NULL,
	"price_date" date NOT NULL,
	"currency" text NOT NULL,
	"buy_below" numeric,
	"risk_rating" integer,
	"top_reason" text NOT NULL,
	"bear_case" text,
	"kill_criterion" text,
	"benchmark_security_id" uuid,
	"benchmark_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pick_records_rank" CHECK (rank between 1 and 10),
	CONSTRAINT "pick_records_followed" CHECK (followed in ('held', 'watched', 'found')),
	CONSTRAINT "pick_records_price_positive" CHECK (price > 0),
	CONSTRAINT "pick_records_risk_rating" CHECK (risk_rating is null or risk_rating between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "pick_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pick_records" ADD CONSTRAINT "pick_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pick_records" ADD CONSTRAINT "pick_records_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pick_records" ADD CONSTRAINT "pick_records_benchmark_security_id_securities_id_fk" FOREIGN KEY ("benchmark_security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pick_records_week_security_uq" ON "pick_records" USING btree ("user_id","week_of","security_id");--> statement-breakpoint
CREATE INDEX "pick_records_user_week_idx" ON "pick_records" USING btree ("user_id","week_of");--> statement-breakpoint
CREATE POLICY "pick_records_select_own" ON "pick_records" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("pick_records"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "pick_records_insert_own" ON "pick_records" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("pick_records"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Recorded picks are immutable (D-052): rows are only removed when their user is deleted.
CREATE TRIGGER pick_records_immutable BEFORE UPDATE OR DELETE ON public.pick_records FOR EACH ROW EXECUTE FUNCTION public.predictions_immutable_guard();
