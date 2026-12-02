import { pgTable, serial, text, uniqueIndex, integer } from "drizzle-orm/pg-core";

export const decks = pgTable(
  "decks",
  {
    id: serial("id").primaryKey(),
    teamId: integer("team_id").notNull(),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("decks_team_name_uq").on(t.teamId, t.name)],
);
