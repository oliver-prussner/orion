ALTER TABLE "theses" ADD COLUMN "conviction" smallint;--> statement-breakpoint
ALTER TABLE "theses" ADD CONSTRAINT "theses_conviction_range" CHECK (conviction is null or conviction between 1 and 5);