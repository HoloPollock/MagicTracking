CREATE TABLE "decks" (
	"id" serial PRIMARY KEY NOT NULL,
	"team_id" integer NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "decks_team_name_uq" ON "decks" USING btree ("team_id","name");