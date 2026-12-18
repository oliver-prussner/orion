CREATE TYPE "public"."data_quality_check" AS ENUM('price_jump', 'price_gap', 'statement_parts', 'balance_sheet');--> statement-breakpoint
CREATE TABLE "data_quality_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"security_id" uuid NOT NULL,
	"check" "data_quality_check" NOT NULL,
	"subject_date" date NOT NULL,
	"detail" text NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "data_quality_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "data_quality_issues" ADD CONSTRAINT "data_quality_issues_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "data_quality_issues_security_check_date_uq" ON "data_quality_issues" USING btree ("security_id","check","subject_date");--> statement-breakpoint
CREATE INDEX "data_quality_issues_open_idx" ON "data_quality_issues" USING btree ("resolved_at");--> statement-breakpoint
CREATE POLICY "data_quality_issues_read" ON "data_quality_issues" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);