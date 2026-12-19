ALTER TABLE "transactions" ADD COLUMN "demerger_rollover" boolean;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "ex_date" date;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_demerger_rollover_only_demergers" CHECK (type::text = 'demerger' or demerger_rollover is null);--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_ex_date_only_dividends" CHECK (ex_date is null or (type::text = 'dividend' and ex_date <= trade_date));