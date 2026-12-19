CREATE TABLE "inbox_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"message_id" text NOT NULL,
	"from_address" text NOT NULL,
	"subject" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"sent_on" date NOT NULL,
	"body_text" text NOT NULL,
	"links" text[] DEFAULT '{}'::text[] NOT NULL,
	"kind" text NOT NULL,
	"code" text,
	"headline" text NOT NULL,
	"link" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"event_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_emails_kind" CHECK (kind in ('announcement', 'price', 'volume', 'ex_dividend', 'ir_email', 'unknown')),
	CONSTRAINT "inbox_emails_status" CHECK (status in ('pending', 'converted', 'ignored')),
	CONSTRAINT "inbox_emails_converted_has_event" CHECK ((status = 'converted') = (event_id is not null)),
	CONSTRAINT "inbox_emails_sizes" CHECK (char_length(message_id) between 1 and 200 and char_length(subject) <= 1000 and char_length(body_text) <= 20000 and char_length(headline) between 1 and 300),
	CONSTRAINT "inbox_emails_code_format" CHECK (code is null or code ~ '^[A-Z0-9]{3,6}$')
);
--> statement-breakpoint
ALTER TABLE "inbox_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inbox_emails" ADD CONSTRAINT "inbox_emails_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_emails_user_message_uq" ON "inbox_emails" USING btree ("user_id","message_id");--> statement-breakpoint
CREATE INDEX "inbox_emails_user_status_idx" ON "inbox_emails" USING btree ("user_id","status","sent_at");--> statement-breakpoint
CREATE POLICY "inbox_emails_select_own" ON "inbox_emails" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("inbox_emails"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_emails_insert_own" ON "inbox_emails" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("inbox_emails"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_emails_update_own" ON "inbox_emails" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("inbox_emails"."user_id" = (select auth.uid())) WITH CHECK ("inbox_emails"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_emails_delete_own" ON "inbox_emails" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("inbox_emails"."user_id" = (select auth.uid()));