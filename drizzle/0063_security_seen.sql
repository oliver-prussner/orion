CREATE TABLE "security_seen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "security_seen" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "security_seen" ADD CONSTRAINT "security_seen_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_seen" ADD CONSTRAINT "security_seen_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_seen_user_security_uq" ON "security_seen" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE POLICY "security_seen_select_own" ON "security_seen" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("security_seen"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "security_seen_insert_own" ON "security_seen" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("security_seen"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "security_seen_update_own" ON "security_seen" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("security_seen"."user_id" = (select auth.uid())) WITH CHECK ("security_seen"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "security_seen_delete_own" ON "security_seen" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("security_seen"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER security_seen_set_updated_at BEFORE UPDATE ON public.security_seen FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
