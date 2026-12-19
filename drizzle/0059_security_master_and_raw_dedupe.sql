CREATE TABLE "security_classifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"security_id" uuid NOT NULL,
	"scheme" text NOT NULL,
	"value" text NOT NULL,
	"source" text NOT NULL,
	"as_of" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_classifications_scheme" CHECK (scheme in ('gics_sector')),
	CONSTRAINT "security_classifications_sector" CHECK (scheme <> 'gics_sector' or value in ('Communication Services', 'Consumer Discretionary', 'Consumer Staples', 'Energy', 'Financials', 'Health Care', 'Industrials', 'Information Technology', 'Materials', 'Real Estate', 'Utilities')),
	CONSTRAINT "security_classifications_source_length" CHECK (char_length(btrim(source)) between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "security_classifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "provider_responses" ALTER COLUMN "body" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_responses" ADD COLUMN "body_gzip" "bytea";--> statement-breakpoint
ALTER TABLE "provider_responses" ADD COLUMN "first_retrieved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "securities" ADD COLUMN "successor_id" uuid;--> statement-breakpoint
ALTER TABLE "security_classifications" ADD CONSTRAINT "security_classifications_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_classifications_security_scheme_uq" ON "security_classifications" USING btree ("security_id","scheme");--> statement-breakpoint
ALTER TABLE "securities" ADD CONSTRAINT "securities_successor_id_securities_id_fk" FOREIGN KEY ("successor_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_responses_sha256_idx" ON "provider_responses" USING btree ("body_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "securities_active_isin_uq" ON "securities" USING btree ("exchange_id","isin") WHERE isin is not null and status = 'active';--> statement-breakpoint
CREATE INDEX "securities_successor_idx" ON "securities" USING btree ("successor_id");--> statement-breakpoint
CREATE INDEX "security_identifiers_current_idx" ON "security_identifiers" USING btree ("security_id","provider") WHERE valid_to is null;--> statement-breakpoint
CREATE INDEX "security_identifiers_current_symbol_idx" ON "security_identifiers" USING btree ("provider","symbol") WHERE valid_to is null;--> statement-breakpoint
ALTER TABLE "provider_responses" ADD CONSTRAINT "provider_responses_one_body" CHECK ((body is null) <> (body_gzip is null));--> statement-breakpoint
ALTER TABLE "provider_responses" ADD CONSTRAINT "provider_responses_first_retrieved" CHECK (first_retrieved_at is null or first_retrieved_at <= retrieved_at);--> statement-breakpoint
ALTER TABLE "securities" ADD CONSTRAINT "securities_successor_not_self" CHECK (successor_id is null or successor_id <> id);--> statement-breakpoint
CREATE POLICY "security_classifications_read" ON "security_classifications" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);