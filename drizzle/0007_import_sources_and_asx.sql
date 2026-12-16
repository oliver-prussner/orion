ALTER TYPE "public"."import_source" ADD VALUE 'commsec_statement_pdf';--> statement-breakpoint
-- Reference data: the Australian Securities Exchange, so imported ASX trades can be matched to the security master.
INSERT INTO "exchanges" ("code", "mic", "name", "country", "currency", "time_zone")
VALUES ('ASX', 'XASX', 'Australian Securities Exchange', 'AU', 'AUD', 'Australia/Sydney')
ON CONFLICT ("code") DO NOTHING;
