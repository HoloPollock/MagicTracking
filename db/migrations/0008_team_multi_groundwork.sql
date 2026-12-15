-- Multi-team groundwork (#447, docs/teams/MULTI_TEAM.md §6). Additive: the running app keeps
-- working, and no team row is rewritten. Hand-edited after drizzle-kit generate: the
-- member_preference backfill and trigger, and the deck FK's SET NULL column list (needs PostgreSQL 15+).
ALTER TABLE "team" ADD COLUMN "created_by_user_id" text;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "emptied_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_created_by_user_id_idx" ON "team" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "team_emptied_at_idx" ON "team" USING btree ("emptied_at") WHERE "team"."emptied_at" is not null;--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_id_team_uq" UNIQUE("id","team_id");--> statement-breakpoint
ALTER TABLE "member_preference" ADD COLUMN "team_id" uuid;--> statement-breakpoint
UPDATE "member_preference" p SET "team_id" = m."team_id" FROM "membership" m WHERE m."id" = p."membership_id";--> statement-breakpoint
-- Only the service guarded this before; a preference pointing into another team is dropped.
UPDATE "member_preference" p SET "last_deck_id" = NULL FROM "deck" d WHERE d."id" = p."last_deck_id" AND d."team_id" <> p."team_id";--> statement-breakpoint
ALTER TABLE "member_preference" ALTER COLUMN "team_id" SET NOT NULL;--> statement-breakpoint
-- The team always comes from the membership, so code that doesn't send team_id keeps working.
CREATE FUNCTION "member_preference_team_id"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."team_id" := (SELECT "team_id" FROM "membership" WHERE "id" = NEW."membership_id");
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "member_preference_team_id_trg" BEFORE INSERT OR UPDATE OF "membership_id", "team_id" ON "member_preference" FOR EACH ROW EXECUTE FUNCTION "member_preference_team_id"();--> statement-breakpoint
ALTER TABLE "member_preference" DROP CONSTRAINT "member_preference_membership_id_membership_id_fk";--> statement-breakpoint
ALTER TABLE "member_preference" DROP CONSTRAINT "member_preference_last_deck_id_deck_id_fk";--> statement-breakpoint
ALTER TABLE "member_preference" ADD CONSTRAINT "member_preference_membership_fk" FOREIGN KEY ("membership_id","team_id") REFERENCES "public"."membership"("id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Clears only last_deck_id (PostgreSQL 15+); clearing team_id too would break NOT NULL.
ALTER TABLE "member_preference" ADD CONSTRAINT "member_preference_deck_fk" FOREIGN KEY ("last_deck_id","team_id") REFERENCES "public"."deck"("id","team_id") ON DELETE SET NULL ("last_deck_id") ON UPDATE no action;
