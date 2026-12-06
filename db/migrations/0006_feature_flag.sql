CREATE TABLE "feature_flag" (
	"key" text NOT NULL,
	"scope" text NOT NULL,
	"team_id" uuid,
	"membership_id" uuid,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flag_target_uq" UNIQUE NULLS NOT DISTINCT("key","team_id","membership_id"),
	CONSTRAINT "feature_flag_scope_ck" CHECK (("feature_flag"."scope" = 'global' and "feature_flag"."team_id" is null and "feature_flag"."membership_id" is null)
        or ("feature_flag"."scope" = 'team' and "feature_flag"."team_id" is not null and "feature_flag"."membership_id" is null)
        or ("feature_flag"."scope" = 'membership' and "feature_flag"."membership_id" is not null and "feature_flag"."team_id" is null))
);
--> statement-breakpoint
ALTER TABLE "feature_flag" ADD CONSTRAINT "feature_flag_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feature_flag" ADD CONSTRAINT "feature_flag_membership_id_membership_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."membership"("id") ON DELETE cascade ON UPDATE no action;