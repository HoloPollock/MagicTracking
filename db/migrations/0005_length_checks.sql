ALTER TABLE "archetype" ADD CONSTRAINT "archetype_display_name_length_ck" CHECK (char_length("archetype"."display_name") <= 60);--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_name_length_ck" CHECK (char_length("deck"."name") <= 80);--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_note_length_ck" CHECK (char_length("match"."note") <= 1000);--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_display_name_length_ck" CHECK (char_length("membership"."display_name") between 1 and 40);--> statement-breakpoint
ALTER TABLE "team" ADD CONSTRAINT "team_name_length_ck" CHECK (char_length("team"."name") between 1 and 60);