CREATE TYPE "public"."corporate_action_type" AS ENUM('dividend', 'split');--> statement-breakpoint
CREATE TABLE "corporate_action_syncs" (
	"security_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"checked_to" date NOT NULL,
	CONSTRAINT "corporate_action_syncs_security_id_provider_pk" PRIMARY KEY("security_id","provider")
);
--> statement-breakpoint
ALTER TABLE "corporate_action_syncs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "corporate_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"security_id" uuid NOT NULL,
	"type" "corporate_action_type" NOT NULL,
	"ex_date" date NOT NULL,
	"pay_date" date,
	"amount" numeric,
	"currency" char(3),
	"franking_percent" numeric,
	"split_from" numeric,
	"split_to" numeric,
	"provider" text NOT NULL,
	"licence" "data_licence" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corporate_actions_shape" CHECK ((type = 'dividend' and amount is not null and amount >= 0 and currency is not null and split_from is null and split_to is null
        and (franking_percent is null or (franking_percent >= 0 and franking_percent <= 100)))
        or (type = 'split' and split_from > 0 and split_to > 0 and amount is null and currency is null and franking_percent is null)),
	CONSTRAINT "corporate_actions_currency_format" CHECK (currency is null or currency ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "corporate_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "corporate_action_syncs" ADD CONSTRAINT "corporate_action_syncs_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_actions" ADD CONSTRAINT "corporate_actions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_actions_security_type_date_provider_uq" ON "corporate_actions" USING btree ("security_id","type","ex_date","provider");--> statement-breakpoint
CREATE POLICY "corporate_action_syncs_read" ON "corporate_action_syncs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "corporate_actions_read" ON "corporate_actions" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);