ALTER TABLE "watchlist_items" ADD COLUMN "added_on" date DEFAULT (now() at time zone 'Australia/Sydney')::date NOT NULL;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD COLUMN "entry_price" numeric;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD COLUMN "target_price" numeric;--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD COLUMN "price_currency" char(3);--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_prices_positive" CHECK ((entry_price is null or entry_price > 0) and (target_price is null or target_price > 0));--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_price_currency" CHECK ((entry_price is null and target_price is null) or price_currency is not null);--> statement-breakpoint
ALTER TABLE "watchlist_items" ADD CONSTRAINT "watchlist_items_price_currency_format" CHECK (price_currency ~ '^[A-Z]{3}$');