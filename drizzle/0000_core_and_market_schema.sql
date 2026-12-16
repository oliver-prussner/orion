CREATE TYPE "public"."audit_action" AS ENUM('create', 'update', 'delete', 'automation_run');--> statement-breakpoint
CREATE TYPE "public"."audit_actor" AS ENUM('user', 'system', 'automation');--> statement-breakpoint
CREATE TYPE "public"."data_licence" AS ENUM('personal', 'public', 'redistributable');--> statement-breakpoint
CREATE TYPE "public"."security_status" AS ENUM('active', 'delisted');--> statement-breakpoint
CREATE TYPE "public"."security_type" AS ENUM('stock', 'etf');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"actor" "audit_actor" NOT NULL,
	"action" "audit_action" NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"context" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"reporting_currency" char(3) DEFAULT 'AUD' NOT NULL,
	"time_zone" text DEFAULT 'Australia/Sydney' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_reporting_currency_format" CHECK (reporting_currency ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exchanges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"mic" text NOT NULL,
	"name" text NOT NULL,
	"country" text NOT NULL,
	"currency" char(3) NOT NULL,
	"time_zone" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchanges_code_unique" UNIQUE("code"),
	CONSTRAINT "exchanges_mic_unique" UNIQUE("mic"),
	CONSTRAINT "exchanges_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "exchanges_country_format" CHECK (country ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "exchanges" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "fx_rates_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"base" char(3) NOT NULL,
	"quote" char(3) NOT NULL,
	"date" date NOT NULL,
	"rate" numeric NOT NULL,
	"provider" text NOT NULL,
	"licence" "data_licence" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fx_rates_daily_currency_format" CHECK (base ~ '^[A-Z]{3}$' and quote ~ '^[A-Z]{3}$'),
	CONSTRAINT "fx_rates_daily_distinct" CHECK (base <> quote),
	CONSTRAINT "fx_rates_daily_positive" CHECK (rate > 0)
);
--> statement-breakpoint
ALTER TABLE "fx_rates_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "prices_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"security_id" uuid NOT NULL,
	"date" date NOT NULL,
	"open" numeric,
	"high" numeric,
	"low" numeric,
	"close" numeric NOT NULL,
	"adjusted_close" numeric,
	"volume" numeric,
	"currency" char(3) NOT NULL,
	"provider" text NOT NULL,
	"licence" "data_licence" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prices_daily_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "prices_daily_non_negative" CHECK (close >= 0 and (open is null or open >= 0) and (high is null or high >= 0) and (low is null or low >= 0) and (volume is null or volume >= 0)),
	CONSTRAINT "prices_daily_high_low" CHECK (high is null or low is null or high >= low)
);
--> statement-breakpoint
ALTER TABLE "prices_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "securities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exchange_id" uuid NOT NULL,
	"ticker" text NOT NULL,
	"name" text NOT NULL,
	"type" "security_type" NOT NULL,
	"currency" char(3) NOT NULL,
	"isin" text,
	"status" "security_status" DEFAULT 'active' NOT NULL,
	"listed_on" date,
	"delisted_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "securities_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "securities_isin_format" CHECK (isin is null or isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
	CONSTRAINT "securities_delisting" CHECK ((status = 'delisted') = (delisted_on is not null))
);
--> statement-breakpoint
ALTER TABLE "securities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "security_identifiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"security_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"symbol" text NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_identifiers_validity" CHECK (valid_to is null or valid_to >= valid_from)
);
--> statement-breakpoint
ALTER TABLE "security_identifiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices_daily" ADD CONSTRAINT "prices_daily_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "securities" ADD CONSTRAINT "securities_exchange_id_exchanges_id_fk" FOREIGN KEY ("exchange_id") REFERENCES "public"."exchanges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_identifiers" ADD CONSTRAINT "security_identifiers_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_user_occurred_idx" ON "audit_log" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "fx_rates_daily_pair_date_provider_uq" ON "fx_rates_daily" USING btree ("base","quote","date","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "prices_daily_security_date_provider_uq" ON "prices_daily" USING btree ("security_id","date","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "securities_active_ticker_uq" ON "securities" USING btree ("exchange_id","ticker") WHERE status = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "security_identifiers_provider_symbol_uq" ON "security_identifiers" USING btree ("provider","symbol","valid_from");--> statement-breakpoint
CREATE INDEX "security_identifiers_security_idx" ON "security_identifiers" USING btree ("security_id");--> statement-breakpoint
CREATE POLICY "audit_log_select_own" ON "audit_log" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("audit_log"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "audit_log_insert_own" ON "audit_log" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("audit_log"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "users_select_own" ON "users" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("users"."id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "users_update_own" ON "users" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("users"."id" = (select auth.uid())) WITH CHECK ("users"."id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "exchanges_read" ON "exchanges" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "fx_rates_daily_read" ON "fx_rates_daily" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "prices_daily_read" ON "prices_daily" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "securities_read" ON "securities" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "security_identifiers_read" ON "security_identifiers" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);