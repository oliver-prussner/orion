CREATE TYPE "public"."entity_kind" AS ENUM('theme', 'industry', 'person', 'commodity', 'macro_series', 'private_company');--> statement-breakpoint
CREATE TYPE "public"."relationship_kind" AS ENUM('competitor_of', 'supplier_to', 'customer_of', 'exposed_to', 'director_of');--> statement-breakpoint
CREATE TABLE "entities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "entity_kind" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entities_name_length" CHECK (char_length(btrim(name)) between 1 and 200),
	CONSTRAINT "entities_description_length" CHECK (description is null or char_length(description) <= 1000)
);
--> statement-breakpoint
ALTER TABLE "entities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "relationship_kind" NOT NULL,
	"from_security_id" uuid,
	"from_entity_id" uuid,
	"to_security_id" uuid,
	"to_entity_id" uuid,
	"category" "evidence_category" NOT NULL,
	"source_id" uuid,
	"note" text,
	"valid_from" date,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relationships_one_from" CHECK (num_nonnulls(from_security_id, from_entity_id) = 1),
	CONSTRAINT "relationships_one_to" CHECK (num_nonnulls(to_security_id, to_entity_id) = 1),
	CONSTRAINT "relationships_not_self" CHECK (from_security_id is distinct from to_security_id or from_security_id is null),
	CONSTRAINT "relationships_not_self_entity" CHECK (from_entity_id is distinct from to_entity_id or from_entity_id is null),
	CONSTRAINT "relationships_dates" CHECK (valid_to is null or valid_from is null or valid_to >= valid_from),
	CONSTRAINT "relationships_factual_needs_source" CHECK (source_id is not null or category in ('orion_assumption', 'analytical_inference', 'speculation')),
	CONSTRAINT "relationships_note_length" CHECK (note is null or char_length(note) <= 1000)
);
--> statement-breakpoint
ALTER TABLE "relationships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "entities" ADD CONSTRAINT "entities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_from_security_id_securities_id_fk" FOREIGN KEY ("from_security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_from_entity_id_entities_id_fk" FOREIGN KEY ("from_entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_to_security_id_securities_id_fk" FOREIGN KEY ("to_security_id") REFERENCES "public"."securities"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_to_entity_id_entities_id_fk" FOREIGN KEY ("to_entity_id") REFERENCES "public"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relationships" ADD CONSTRAINT "relationships_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entities_user_kind_name_uq" ON "entities" USING btree ("user_id","kind",lower("name"));--> statement-breakpoint
CREATE INDEX "relationships_user_from_security_idx" ON "relationships" USING btree ("user_id","from_security_id");--> statement-breakpoint
CREATE INDEX "relationships_user_to_security_idx" ON "relationships" USING btree ("user_id","to_security_id");--> statement-breakpoint
CREATE INDEX "relationships_from_entity_idx" ON "relationships" USING btree ("from_entity_id");--> statement-breakpoint
CREATE INDEX "relationships_to_entity_idx" ON "relationships" USING btree ("to_entity_id");--> statement-breakpoint
CREATE POLICY "entities_select_own" ON "entities" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("entities"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "entities_insert_own" ON "entities" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("entities"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "entities_update_own" ON "entities" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("entities"."user_id" = (select auth.uid())) WITH CHECK ("entities"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "entities_delete_own" ON "entities" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("entities"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "relationships_select_own" ON "relationships" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("relationships"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "relationships_insert_own" ON "relationships" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("relationships"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "relationships_update_own" ON "relationships" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("relationships"."user_id" = (select auth.uid())) WITH CHECK ("relationships"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "relationships_delete_own" ON "relationships" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("relationships"."user_id" = (select auth.uid()));
--> statement-breakpoint
CREATE TRIGGER entities_set_updated_at BEFORE UPDATE ON public.entities FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
--> statement-breakpoint
CREATE TRIGGER relationships_set_updated_at BEFORE UPDATE ON public.relationships FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
