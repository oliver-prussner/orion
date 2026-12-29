CREATE TYPE "public"."first_look_verdict" AS ENUM('full_case', 'on_hold', 'set_aside');--> statement-breakpoint
CREATE TABLE "first_looks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"exchange_code" text NOT NULL,
	"ticker" text NOT NULL,
	"company_name" text NOT NULL,
	"looked_on" date NOT NULL,
	"currency" text NOT NULL,
	"price" numeric NOT NULL,
	"price_date" date NOT NULL,
	"bear" numeric,
	"base" numeric,
	"bull" numeric,
	"verdict" "first_look_verdict" NOT NULL,
	"reason" text NOT NULL,
	"look_again_below" numeric,
	"look_again_when" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "first_looks_price_positive" CHECK (price > 0),
	CONSTRAINT "first_looks_values" CHECK ((bear is null) = (base is null) and (base is null) = (bull is null) and (base is null or (bear <= base and base <= bull))),
	CONSTRAINT "first_looks_reason_length" CHECK (char_length(btrim(reason)) between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "first_looks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "first_looks" ADD CONSTRAINT "first_looks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "first_looks_user_listing_idx" ON "first_looks" USING btree ("user_id","exchange_code","ticker","looked_on");--> statement-breakpoint
CREATE POLICY "first_looks_select_own" ON "first_looks" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("first_looks"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "first_looks_insert_own" ON "first_looks" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("first_looks"."user_id" = (select auth.uid()));