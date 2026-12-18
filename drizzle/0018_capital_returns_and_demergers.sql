ALTER TYPE "public"."transaction_type" ADD VALUE 'capital_return';--> statement-breakpoint
ALTER TYPE "public"."transaction_type" ADD VALUE 'demerger';--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_shape";--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "cost_base_percent" numeric;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_cost_base_percent_only_demergers" CHECK (type::text = 'demerger' or cost_base_percent is null);--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_shape" CHECK (case type::text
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
        when 'capital_return' then security_id is not null and coalesce(amount > 0, false)
        when 'demerger' then security_id is not null and coalesce(related_security_id <> security_id, false)
          and coalesce(related_quantity > 0, false) and coalesce(cost_base_percent between 0 and 100, false) and amount is null
      end);