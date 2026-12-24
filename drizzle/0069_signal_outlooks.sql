ALTER TYPE "public"."event_kind" ADD VALUE 'public_record';--> statement-breakpoint
CREATE TABLE "signal_outlooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"signal_id" uuid NOT NULL,
	"method" text NOT NULL,
	"made_on" date NOT NULL,
	"volatility" numeric NOT NULL,
	"volatility_basis" text NOT NULL,
	"estimates" jsonb NOT NULL,
	"basis" jsonb NOT NULL,
	"benchmark_security_id" uuid,
	"benchmark_label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signal_outlooks_volatility" CHECK (volatility > 0),
	CONSTRAINT "signal_outlooks_volatility_basis" CHECK (volatility_basis in ('own_prices', 'assumed'))
);
--> statement-breakpoint
ALTER TABLE "signal_outlooks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signal_outlooks" ADD CONSTRAINT "signal_outlooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_outlooks" ADD CONSTRAINT "signal_outlooks_signal_id_idea_signals_id_fk" FOREIGN KEY ("signal_id") REFERENCES "public"."idea_signals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_outlooks" ADD CONSTRAINT "signal_outlooks_benchmark_security_id_securities_id_fk" FOREIGN KEY ("benchmark_security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "signal_outlooks_signal_uq" ON "signal_outlooks" USING btree ("signal_id");--> statement-breakpoint
CREATE INDEX "signal_outlooks_user_idx" ON "signal_outlooks" USING btree ("user_id","made_on");--> statement-breakpoint
CREATE POLICY "signal_outlooks_select_own" ON "signal_outlooks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("signal_outlooks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "signal_outlooks_insert_own" ON "signal_outlooks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("signal_outlooks"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Outcome estimates are immutable (D-054): rows are only removed when their user is deleted.
CREATE TRIGGER signal_outlooks_immutable BEFORE UPDATE OR DELETE ON public.signal_outlooks FOR EACH ROW EXECUTE FUNCTION public.predictions_immutable_guard();--> statement-breakpoint
-- An estimate belongs to the user of its signal.
CREATE OR REPLACE FUNCTION public.signal_outlooks_owner_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.idea_signals s WHERE s.id = NEW.signal_id AND s.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'signal % does not belong to the estimate''s user', NEW.signal_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER signal_outlooks_owner BEFORE INSERT ON public.signal_outlooks FOR EACH ROW EXECUTE FUNCTION public.signal_outlooks_owner_guard();
