CREATE TABLE "season" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"format" text NOT NULL,
	"name" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "season_team_format_starts_on_uq" UNIQUE("team_id","format","starts_on"),
	CONSTRAINT "season_name_length_ck" CHECK (char_length("season"."name") between 1 and 40),
	CONSTRAINT "season_dates_ck" CHECK ("season"."ends_on" >= "season"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "season" ADD CONSTRAINT "season_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "season" ADD CONSTRAINT "season_format_format_key_fk" FOREIGN KEY ("format") REFERENCES "public"."format"("key") ON DELETE restrict ON UPDATE no action;