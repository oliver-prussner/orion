CREATE TYPE "public"."import_source" AS ENUM('commsec_transactions_csv', 'commsec_contract_note', 'commsec_holdings_csv');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('previewed', 'committed', 'failed');--> statement-breakpoint
CREATE TYPE "public"."transaction_type" AS ENUM('buy', 'sell', 'deposit', 'withdrawal', 'dividend', 'fee', 'interest', 'split', 'takeover');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"broker" text,
	"base_currency" char(3) NOT NULL,
	"opened_on" date,
	"closed_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_base_currency_format" CHECK (base_currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "accounts_closed_after_opened" CHECK (closed_on is null or opened_on is null or closed_on >= opened_on)
);
--> statement-breakpoint
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"source" "import_source" NOT NULL,
	"file_name" text,
	"file_sha256" text NOT NULL,
	"status" "import_status" DEFAULT 'previewed' NOT NULL,
	"row_count" integer,
	"error" text,
	"committed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_batches_sha256_format" CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "import_batches_committed_at" CHECK ((status = 'committed') = (committed_at is not null))
);
--> statement-breakpoint
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"type" "transaction_type" NOT NULL,
	"trade_date" date NOT NULL,
	"settlement_date" date,
	"security_id" uuid,
	"quantity" numeric,
	"price" numeric,
	"amount" numeric,
	"currency" char(3) NOT NULL,
	"fees" numeric DEFAULT '0' NOT NULL,
	"fx_rate" numeric,
	"franking_percent" numeric,
	"franking_credit" numeric,
	"withholding_tax" numeric,
	"split_from" numeric,
	"split_to" numeric,
	"related_security_id" uuid,
	"related_quantity" numeric,
	"import_batch_id" uuid,
	"external_reference" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transactions_currency_format" CHECK (currency ~ '^[A-Z]{3}$'),
	CONSTRAINT "transactions_non_negative" CHECK (coalesce(amount, 0) >= 0 and fees >= 0 and coalesce(price, 0) >= 0 and coalesce(franking_credit, 0) >= 0 and coalesce(withholding_tax, 0) >= 0),
	CONSTRAINT "transactions_fx_rate_positive" CHECK (fx_rate is null or fx_rate > 0),
	CONSTRAINT "transactions_franking_range" CHECK (franking_percent is null or (franking_percent >= 0 and franking_percent <= 100)),
	CONSTRAINT "transactions_settles_after_trade" CHECK (settlement_date is null or settlement_date >= trade_date),
	CONSTRAINT "transactions_shape" CHECK (case type
        when 'buy' then security_id is not null and quantity > 0 and price is not null and amount is not null
        when 'sell' then security_id is not null and quantity > 0 and price is not null and amount is not null
        when 'deposit' then security_id is null and amount > 0
        when 'withdrawal' then security_id is null and amount > 0
        when 'interest' then security_id is null and amount > 0
        when 'fee' then amount > 0
        when 'dividend' then security_id is not null and amount > 0
        when 'split' then security_id is not null and split_from > 0 and split_to > 0 and amount is null
        when 'takeover' then security_id is not null and related_security_id is not null and related_security_id <> security_id
          and quantity > 0 and related_quantity > 0
      end),
	CONSTRAINT "transactions_franking_only_dividends" CHECK (type = 'dividend' or (franking_percent is null and franking_credit is null))
);
--> statement-breakpoint
ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_related_security_id_securities_id_fk" FOREIGN KEY ("related_security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_import_batch_id_import_batches_id_fk" FOREIGN KEY ("import_batch_id") REFERENCES "public"."import_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_user_name_uq" ON "accounts" USING btree ("user_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "import_batches_user_file_uq" ON "import_batches" USING btree ("user_id","file_sha256");--> statement-breakpoint
CREATE INDEX "transactions_account_date_idx" ON "transactions" USING btree ("account_id","trade_date");--> statement-breakpoint
CREATE INDEX "transactions_user_security_idx" ON "transactions" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transactions_account_reference_uq" ON "transactions" USING btree ("account_id","type","external_reference") WHERE external_reference is not null;--> statement-breakpoint
CREATE POLICY "accounts_select_own" ON "accounts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("accounts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "accounts_insert_own" ON "accounts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("accounts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "accounts_update_own" ON "accounts" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("accounts"."user_id" = (select auth.uid())) WITH CHECK ("accounts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "accounts_delete_own" ON "accounts" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("accounts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "import_batches_select_own" ON "import_batches" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("import_batches"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "import_batches_insert_own" ON "import_batches" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("import_batches"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "import_batches_update_own" ON "import_batches" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("import_batches"."user_id" = (select auth.uid())) WITH CHECK ("import_batches"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "import_batches_delete_own" ON "import_batches" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("import_batches"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "transactions_select_own" ON "transactions" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("transactions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "transactions_insert_own" ON "transactions" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("transactions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "transactions_update_own" ON "transactions" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("transactions"."user_id" = (select auth.uid())) WITH CHECK ("transactions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "transactions_delete_own" ON "transactions" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("transactions"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER accounts_set_updated_at BEFORE UPDATE ON public.accounts FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER import_batches_set_updated_at BEFORE UPDATE ON public.import_batches FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER transactions_set_updated_at BEFORE UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
-- An import batch, and a transaction's account and batch, must belong to the row's user.
CREATE OR REPLACE FUNCTION public.import_batches_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = NEW.account_id AND a.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'import batch account % does not belong to the batch''s user', NEW.account_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER import_batches_same_user BEFORE INSERT OR UPDATE ON public.import_batches FOR EACH ROW EXECUTE FUNCTION public.import_batches_same_user();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.transactions_same_user() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.id = NEW.account_id AND a.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'transaction account % does not belong to the transaction''s user', NEW.account_id;
  END IF;
  IF NEW.import_batch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.import_batches b WHERE b.id = NEW.import_batch_id AND b.user_id = NEW.user_id AND b.account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'transaction import batch % does not belong to the same user and account', NEW.import_batch_id;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER transactions_same_user BEFORE INSERT OR UPDATE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.transactions_same_user();
