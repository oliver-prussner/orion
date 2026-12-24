CREATE TABLE "classification_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tree_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"target" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classification_categories_name_length" CHECK (length(btrim("classification_categories"."name")) between 1 and 60),
	CONSTRAINT "classification_categories_target_range" CHECK ("classification_categories"."target" is null or ("classification_categories"."target" >= 0 and "classification_categories"."target" <= 1))
);
--> statement-breakpoint
ALTER TABLE "classification_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "classification_trees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classification_trees_name_length" CHECK (length(btrim("classification_trees"."name")) between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "classification_trees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "classification_weights" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"security_id" uuid NOT NULL,
	"weight" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classification_weights_weight_range" CHECK ("classification_weights"."weight" > 0 and "classification_weights"."weight" <= 1)
);
--> statement-breakpoint
ALTER TABLE "classification_weights" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "classification_categories" ADD CONSTRAINT "classification_categories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_categories" ADD CONSTRAINT "classification_categories_tree_id_classification_trees_id_fk" FOREIGN KEY ("tree_id") REFERENCES "public"."classification_trees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_trees" ADD CONSTRAINT "classification_trees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_weights" ADD CONSTRAINT "classification_weights_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_weights" ADD CONSTRAINT "classification_weights_category_id_classification_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."classification_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classification_weights" ADD CONSTRAINT "classification_weights_security_id_securities_id_fk" FOREIGN KEY ("security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "classification_categories_tree_name_uq" ON "classification_categories" USING btree ("tree_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "classification_trees_user_name_uq" ON "classification_trees" USING btree ("user_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "classification_weights_category_security_uq" ON "classification_weights" USING btree ("category_id","security_id");--> statement-breakpoint
CREATE INDEX "classification_weights_user_security_idx" ON "classification_weights" USING btree ("user_id","security_id");--> statement-breakpoint
CREATE POLICY "classification_categories_select_own" ON "classification_categories" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("classification_categories"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_categories_insert_own" ON "classification_categories" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("classification_categories"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_categories_update_own" ON "classification_categories" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("classification_categories"."user_id" = (select auth.uid())) WITH CHECK ("classification_categories"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_categories_delete_own" ON "classification_categories" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("classification_categories"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_trees_select_own" ON "classification_trees" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("classification_trees"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_trees_insert_own" ON "classification_trees" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("classification_trees"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_trees_update_own" ON "classification_trees" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("classification_trees"."user_id" = (select auth.uid())) WITH CHECK ("classification_trees"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_trees_delete_own" ON "classification_trees" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("classification_trees"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_weights_select_own" ON "classification_weights" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("classification_weights"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_weights_insert_own" ON "classification_weights" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("classification_weights"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_weights_update_own" ON "classification_weights" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("classification_weights"."user_id" = (select auth.uid())) WITH CHECK ("classification_weights"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "classification_weights_delete_own" ON "classification_weights" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("classification_weights"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE TRIGGER classification_trees_set_updated_at BEFORE UPDATE ON public.classification_trees FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER classification_categories_set_updated_at BEFORE UPDATE ON public.classification_categories FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();--> statement-breakpoint
CREATE TRIGGER classification_weights_set_updated_at BEFORE UPDATE ON public.classification_weights FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();