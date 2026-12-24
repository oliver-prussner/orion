CREATE TABLE "signal_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"outlook_id" uuid NOT NULL,
	"months" integer NOT NULL,
	"result" jsonb NOT NULL,
	"cause" text NOT NULL,
	"explanation" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"source" text NOT NULL,
	"rejected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signal_reviews_months" CHECK (months in (1, 3, 6, 12)),
	CONSTRAINT "signal_reviews_explanation_length" CHECK (char_length(explanation) between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "signal_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "signal_reviews" ADD CONSTRAINT "signal_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_reviews" ADD CONSTRAINT "signal_reviews_outlook_id_signal_outlooks_id_fk" FOREIGN KEY ("outlook_id") REFERENCES "public"."signal_outlooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "signal_reviews_mark_uq" ON "signal_reviews" USING btree ("user_id","outlook_id","months") WHERE rejected_at is null;--> statement-breakpoint
CREATE POLICY "signal_reviews_select_own" ON "signal_reviews" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("signal_reviews"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "signal_reviews_insert_own" ON "signal_reviews" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("signal_reviews"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "signal_reviews_update_own" ON "signal_reviews" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("signal_reviews"."user_id" = (select auth.uid())) WITH CHECK ("signal_reviews"."user_id" = (select auth.uid()));--> statement-breakpoint
-- A review keeps its wording (D-055): the only change allowed is rejecting it, once. Rows go only with their user.
CREATE OR REPLACE FUNCTION public.signal_reviews_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.signal_outlooks o WHERE o.id = NEW.outlook_id AND o.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'estimate % does not belong to the review''s user', NEW.outlook_id;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.rejected_at IS NOT NULL OR NEW.rejected_at IS NULL
    OR to_jsonb(NEW) - 'rejected_at' IS DISTINCT FROM to_jsonb(OLD) - 'rejected_at' THEN
    RAISE EXCEPTION 'signal reviews are immutable; a standing one can only be rejected';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER signal_reviews_guard BEFORE INSERT OR UPDATE ON public.signal_reviews FOR EACH ROW EXECUTE FUNCTION public.signal_reviews_guard();
