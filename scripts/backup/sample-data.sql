-- Made-up rows for the backup pipeline's self-test (no real data). Run after
-- the Supabase stub and the migrations, against a throwaway Postgres.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000000b1', 'backup-test@example.com');
INSERT INTO public.users (id, email) VALUES ('00000000-0000-4000-8000-0000000000b1', 'backup-test@example.com');
INSERT INTO public.exchanges (code, mic, name, country, currency, time_zone)
  VALUES ('TST', 'XTST', 'Test Exchange', 'AU', 'AUD', 'Australia/Sydney');
INSERT INTO public.securities (exchange_id, ticker, name, type, currency)
  SELECT id, 'TST1', 'Test Security One', 'stock', 'AUD' FROM public.exchanges WHERE code = 'TST';
INSERT INTO public.prices_daily (security_id, date, close, currency, provider, licence, retrieved_at)
  SELECT id, '2026-12-15', '1.2345', 'AUD', 'test', 'personal', now() FROM public.securities WHERE ticker = 'TST1';
INSERT INTO public.fx_rates_daily (base, quote, date, rate, provider, licence, retrieved_at)
  VALUES ('AUD', 'USD', '2026-12-15', '0.6445', 'test', 'personal', now());
