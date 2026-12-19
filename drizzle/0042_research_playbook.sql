ALTER TABLE "research_versions" ADD COLUMN "playbook_id" text;--> statement-breakpoint
ALTER TABLE "research_versions" ADD COLUMN "playbook_version" integer;--> statement-breakpoint
ALTER TABLE "research_versions" ADD CONSTRAINT "research_versions_playbook" CHECK ((playbook_id is null) = (playbook_version is null) and coalesce(playbook_version > 0, true));