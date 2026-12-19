CREATE TABLE "inbox_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"file_name" text NOT NULL,
	"file_sha256" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content" "bytea" NOT NULL,
	"email_subject" text,
	"email_date" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"problem" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_documents_kind" CHECK (kind in ('contract_note')),
	CONSTRAINT "inbox_documents_status" CHECK (status in ('pending', 'unreadable', 'imported', 'dismissed')),
	CONSTRAINT "inbox_documents_problem" CHECK ((status = 'unreadable') = (problem is not null)),
	CONSTRAINT "inbox_documents_size" CHECK (size_bytes between 1 and 1048576 and size_bytes = octet_length(content)),
	CONSTRAINT "inbox_documents_sha_format" CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "inbox_documents_file_name_length" CHECK (char_length(file_name) between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "inbox_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inbox_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"label" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_keys_hash_format" CHECK (key_hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "inbox_keys_label_length" CHECK (char_length(btrim(label)) between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "inbox_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inbox_documents" ADD CONSTRAINT "inbox_documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_keys" ADD CONSTRAINT "inbox_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_documents_user_sha_uq" ON "inbox_documents" USING btree ("user_id","file_sha256");--> statement-breakpoint
CREATE INDEX "inbox_documents_user_status_idx" ON "inbox_documents" USING btree ("user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_keys_hash_uq" ON "inbox_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE POLICY "inbox_documents_select_own" ON "inbox_documents" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("inbox_documents"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_documents_insert_own" ON "inbox_documents" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("inbox_documents"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_documents_update_own" ON "inbox_documents" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("inbox_documents"."user_id" = (select auth.uid())) WITH CHECK ("inbox_documents"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_documents_delete_own" ON "inbox_documents" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("inbox_documents"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_keys_select_own" ON "inbox_keys" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("inbox_keys"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_keys_insert_own" ON "inbox_keys" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("inbox_keys"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_keys_update_own" ON "inbox_keys" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("inbox_keys"."user_id" = (select auth.uid())) WITH CHECK ("inbox_keys"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "inbox_keys_delete_own" ON "inbox_keys" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("inbox_keys"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER inbox_keys_set_updated_at BEFORE UPDATE ON public.inbox_keys FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER inbox_documents_set_updated_at BEFORE UPDATE ON public.inbox_documents FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
