ALTER TABLE "management_promises" ADD COLUMN "target_low" numeric;--> statement-breakpoint
ALTER TABLE "management_promises" ADD COLUMN "target_high" numeric;--> statement-breakpoint
ALTER TABLE "management_promises" ADD COLUMN "target_unit" text;--> statement-breakpoint
ALTER TABLE "management_promises" ADD COLUMN "target_better" text;--> statement-breakpoint
ALTER TABLE "management_promises" ADD COLUMN "actual" numeric;--> statement-breakpoint
ALTER TABLE "management_promises" ADD COLUMN "recorded_by" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "management_promises" ADD COLUMN "outcome_by" text;--> statement-breakpoint
ALTER TABLE "management_promises" ADD CONSTRAINT "management_promises_target" CHECK ((target_better is null and target_low is null and target_high is null and target_unit is null) or (target_unit is not null and ((target_better = 'higher' and target_low is not null) or (target_better = 'lower' and target_high is not null)) and (target_low is null or target_high is null or target_low <= target_high)));--> statement-breakpoint
ALTER TABLE "management_promises" ADD CONSTRAINT "management_promises_recorded_by" CHECK (recorded_by in ('user', 'claude') and (outcome_by is null or outcome_by in ('user', 'claude')) and (outcome is not null or (outcome_by is null and actual is null)));--> statement-breakpoint
-- An outcome Claude recorded (D-192) can be taken back whole, which opens the promise again; nothing else about a resolved promise can change, and one ollie recorded stays.
CREATE OR REPLACE FUNCTION public.management_promises_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.outcome IS NOT NULL AND NOT (TG_OP = 'UPDATE' AND OLD.outcome_by = 'claude' AND NEW.outcome IS NULL) THEN
    RAISE EXCEPTION 'A resolved management promise is a permanent record and cannot be changed or deleted';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.user_id, NEW.security_id, NEW.kind, NEW.statement, NEW.made_on, NEW.due_by, NEW.source_description, NEW.source_url, NEW.event_id, NEW.target_low, NEW.target_high, NEW.target_unit, NEW.target_better, NEW.recorded_by)
     IS DISTINCT FROM (OLD.user_id, OLD.security_id, OLD.kind, OLD.statement, OLD.made_on, OLD.due_by, OLD.source_description, OLD.source_url, OLD.event_id, OLD.target_low, OLD.target_high, OLD.target_unit, OLD.target_better, OLD.recorded_by) THEN
    RAISE EXCEPTION 'Only the outcome of a management promise can be recorded; enter a corrected promise instead';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
