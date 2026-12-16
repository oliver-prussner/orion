CREATE TYPE "public"."accounting_standard" AS ENUM('us_gaap', 'ifrs', 'other', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."period_length" AS ENUM('annual', 'half_year', 'quarter');--> statement-breakpoint
CREATE TYPE "public"."statement_type" AS ENUM('income', 'balance_sheet', 'cash_flow');--> statement-breakpoint
CREATE TABLE "financial_line_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"report_id" uuid NOT NULL,
	"code" text,
	"label" text NOT NULL,
	"value" numeric NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_line_items_label_present" CHECK (length(trim(label)) > 0)
);
--> statement-breakpoint
ALTER TABLE "financial_line_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "financial_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"security_id" uuid NOT NULL,
	"statement_type" "statement_type" NOT NULL,
	"fiscal_period" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"period_length" "period_length" NOT NULL,
	"accounting_standard" "accounting_standard" NOT NULL,
	"currency" char(3) NOT NULL,
	"unit" numeric NOT NULL,
	"provider" text NOT NULL,
	"licence" "data_licence" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_reports_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "financial_reports_period_order" CHECK (period_start <= period_end),
	CONSTRAINT "financial_reports_unit_positive" CHECK (unit > 0)
);
--> statement-breakpoint
ALTER TABLE "financial_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "financial_line_items" ADD CONSTRAINT "financial_line_items_report_id_financial_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."financial_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_reports" ADD CONSTRAINT "financial_reports_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "financial_line_items_code_uq" ON "financial_line_items" USING btree ("report_id","code") WHERE code is not null;--> statement-breakpoint
CREATE INDEX "financial_line_items_report_idx" ON "financial_line_items" USING btree ("report_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_reports_period_uq" ON "financial_reports" USING btree ("security_id","statement_type","period_length","period_end","provider");--> statement-breakpoint
CREATE INDEX "financial_reports_security_idx" ON "financial_reports" USING btree ("security_id","period_end");--> statement-breakpoint
CREATE POLICY "financial_line_items_read" ON "financial_line_items" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "financial_reports_read" ON "financial_reports" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE TRIGGER financial_reports_set_updated_at BEFORE UPDATE ON public.financial_reports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER financial_line_items_set_updated_at BEFORE UPDATE ON public.financial_line_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
