CREATE TABLE "set_aside_drafts" (
	"user_id" uuid NOT NULL,
	"draft_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"set_aside_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "set_aside_drafts_user_id_draft_id_pk" PRIMARY KEY("user_id","draft_id")
);
--> statement-breakpoint
ALTER TABLE "set_aside_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "set_aside_drafts" ADD CONSTRAINT "set_aside_drafts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "set_aside_drafts" ADD CONSTRAINT "set_aside_drafts_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "set_aside_drafts_select_own" ON "set_aside_drafts" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("set_aside_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "set_aside_drafts_insert_own" ON "set_aside_drafts" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("set_aside_drafts"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "set_aside_drafts_delete_own" ON "set_aside_drafts" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("set_aside_drafts"."user_id" = (select auth.uid()));