-- Must precede the composite FKs that reference membership (id, team_id).
ALTER TABLE "membership" ADD CONSTRAINT "membership_id_team_uq" UNIQUE("id","team_id");
--> statement-breakpoint
CREATE TABLE "archetype" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"format" text NOT NULL,
	"display_name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"canonical_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "archetype_team_format_name_uq" UNIQUE("team_id","format","normalized_name"),
	CONSTRAINT "archetype_id_team_format_uq" UNIQUE("id","team_id","format")
);
--> statement-breakpoint
CREATE TABLE "deck" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"owner_membership_id" uuid NOT NULL,
	"name" text NOT NULL,
	"format" text NOT NULL,
	"archetype_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deck_id_team_format_uq" UNIQUE("id","team_id","format"),
	CONSTRAINT "deck_version_ck" CHECK ("deck"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "member_preference" (
	"membership_id" uuid PRIMARY KEY NOT NULL,
	"last_deck_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game" (
	"match_id" uuid NOT NULL,
	"ordinal" integer NOT NULL,
	"result" text NOT NULL,
	CONSTRAINT "game_pk" PRIMARY KEY("match_id","ordinal"),
	CONSTRAINT "game_ordinal_ck" CHECK ("game"."ordinal" >= 1),
	CONSTRAINT "game_result_ck" CHECK ("game"."result" in ('W', 'L', 'D'))
);
--> statement-breakpoint
CREATE TABLE "idempotency_record" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_membership_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_actor_operation_key_uq" UNIQUE("actor_membership_id","operation","key")
);
--> statement-breakpoint
CREATE TABLE "match" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"reporter_membership_id" uuid NOT NULL,
	"deck_id" uuid NOT NULL,
	"format" text NOT NULL,
	"own_archetype_id" uuid NOT NULL,
	"opponent_status" text NOT NULL,
	"opponent_archetype_id" uuid,
	"entry_mode" text NOT NULL,
	"outcome" text NOT NULL,
	"note" text,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "match_opponent_status_ck" CHECK ("match"."opponent_status" in ('known', 'unknown')),
	CONSTRAINT "match_opponent_archetype_ck" CHECK (("match"."opponent_status" = 'known') = ("match"."opponent_archetype_id" is not null)),
	CONSTRAINT "match_entry_mode_ck" CHECK ("match"."entry_mode" in ('games', 'match_only')),
	CONSTRAINT "match_outcome_ck" CHECK ("match"."outcome" in ('W', 'L', 'D')),
	CONSTRAINT "match_version_ck" CHECK ("match"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "invite" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"creator_membership_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invite_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "archetype" ADD CONSTRAINT "archetype_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archetype" ADD CONSTRAINT "archetype_format_format_key_fk" FOREIGN KEY ("format") REFERENCES "public"."format"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archetype" ADD CONSTRAINT "archetype_canonical_fk" FOREIGN KEY ("canonical_id","team_id","format") REFERENCES "public"."archetype"("id","team_id","format") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_format_format_key_fk" FOREIGN KEY ("format") REFERENCES "public"."format"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_owner_fk" FOREIGN KEY ("owner_membership_id","team_id") REFERENCES "public"."membership"("id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deck" ADD CONSTRAINT "deck_archetype_fk" FOREIGN KEY ("archetype_id","team_id","format") REFERENCES "public"."archetype"("id","team_id","format") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_preference" ADD CONSTRAINT "member_preference_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_preference" ADD CONSTRAINT "member_preference_last_deck_id_deck_id_fk" FOREIGN KEY ("last_deck_id") REFERENCES "public"."deck"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game" ADD CONSTRAINT "game_match_id_match_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."match"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_actor_membership_id_membership_id_fk" FOREIGN KEY ("actor_membership_id") REFERENCES "public"."membership"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_format_format_key_fk" FOREIGN KEY ("format") REFERENCES "public"."format"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_reporter_fk" FOREIGN KEY ("reporter_membership_id","team_id") REFERENCES "public"."membership"("id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_deck_fk" FOREIGN KEY ("deck_id","team_id","format") REFERENCES "public"."deck"("id","team_id","format") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_own_archetype_fk" FOREIGN KEY ("own_archetype_id","team_id","format") REFERENCES "public"."archetype"("id","team_id","format") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match" ADD CONSTRAINT "match_opponent_archetype_fk" FOREIGN KEY ("opponent_archetype_id","team_id","format") REFERENCES "public"."archetype"("id","team_id","format") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_creator_fk" FOREIGN KEY ("creator_membership_id","team_id") REFERENCES "public"."membership"("id","team_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_team_logged_idx" ON "match" USING btree ("team_id","logged_at","id");--> statement-breakpoint
CREATE INDEX "match_reporter_logged_idx" ON "match" USING btree ("reporter_membership_id","logged_at","id");
