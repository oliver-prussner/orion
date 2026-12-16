CREATE TABLE "provider_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"request_key" text NOT NULL,
	"request" text NOT NULL,
	"content_type" text NOT NULL,
	"body" text NOT NULL,
	"body_sha256" text NOT NULL,
	"licence" "data_licence" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_responses_sha256_format" CHECK (body_sha256 ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "provider_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "provider_responses_lookup_idx" ON "provider_responses" USING btree ("provider","request_key","retrieved_at");