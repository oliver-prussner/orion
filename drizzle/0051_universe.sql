CREATE TABLE "universe_companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"cik" text NOT NULL,
	"name" text NOT NULL,
	"ticker" text,
	"exchange" text,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "universe_companies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "universe_figures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"cik" text NOT NULL,
	"metric" text NOT NULL,
	"period" text NOT NULL,
	"period_end" date NOT NULL,
	"value" numeric NOT NULL,
	"currency" char(3) NOT NULL,
	"accession" text NOT NULL,
	"concept" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "universe_figures_currency_format" CHECK (currency ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "universe_figures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "universe_companies_cik_uq" ON "universe_companies" USING btree ("provider","cik");--> statement-breakpoint
CREATE INDEX "universe_companies_ticker_idx" ON "universe_companies" USING btree ("ticker");--> statement-breakpoint
CREATE UNIQUE INDEX "universe_figures_fact_uq" ON "universe_figures" USING btree ("provider","cik","metric","period","accession");--> statement-breakpoint
CREATE INDEX "universe_figures_metric_idx" ON "universe_figures" USING btree ("metric","period");--> statement-breakpoint
CREATE POLICY "universe_companies_read" ON "universe_companies" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "universe_figures_read" ON "universe_figures" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);