import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { pendingMigrations, statementsToReview } from '../../../scripts/ops/pending-migrations'

const file = (tag: string) => readFileSync(`db/migrations/${tag}.sql`, 'utf8')
const needsReview = (sql: string) => statementsToReview(sql).length > 0

describe('pendingMigrations', () => {
  const journal = [
    { tag: '0000_a', when: 10 },
    { tag: '0001_b', when: 30 },
    { tag: '0002_c', when: 20 },
  ]

  it('lists what the database has not applied, in journal order', () => {
    expect(pendingMigrations(journal, [10]).map((e) => e.tag)).toEqual(['0001_b', '0002_c'])
    expect(pendingMigrations(journal, [10, 20, 30])).toEqual([])
  })

  it('still lists one older than the newest applied, which Drizzle would silently skip', () => {
    expect(pendingMigrations(journal, [10, 30]).map((e) => e.tag)).toEqual(['0002_c'])
  })

  it('ignores applied migrations this commit does not know (a newer commit ran first)', () => {
    expect(pendingMigrations(journal, [10, 20, 30, 40])).toEqual([])
  })
})

describe('statementsToReview', () => {
  it.each([
    '0003_match_deck_index',
    '0006_feature_flag',
    '0007_match_opponent_member',
    '0009_seasons',
    '0010_match_details',
  ])('lets the additive migration %s through', (tag) =>
    expect(statementsToReview(file(tag))).toEqual([]),
  )

  it.each([
    '0002_auth_minimal_data',
    '0004_erase_member_identity',
    '0005_length_checks',
    '0008_team_multi_groundwork',
  ])('holds %s, which changes rules on existing tables', (tag) =>
    expect(needsReview(file(tag))).toBe(true),
  )

  it('allows any constraint on a table created earlier in the same batch', () => {
    const created = new Set<string>()
    expect(statementsToReview('CREATE TABLE "new" ("id" uuid NOT NULL);', created)).toEqual([])
    const next =
      'ALTER TABLE "new" ADD CONSTRAINT "u" UNIQUE("id"); CREATE UNIQUE INDEX "i" ON "new" ("id");'
    expect(statementsToReview(next, created)).toEqual([])
    expect(needsReview(next)).toBe(true)
  })

  it.each([
    ['a nullable column', 'ALTER TABLE "deck" ADD COLUMN "type" text;'],
    [
      'a required column with a default',
      `ALTER TABLE "deck" ADD COLUMN "a" text DEFAULT 'x' NOT NULL;`,
    ],
    [
      'a default with commas',
      'ALTER TABLE "deck" ADD COLUMN "a" int DEFAULT greatest(1, 2) NOT NULL;',
    ],
    [
      'a composite foreign key on a new column',
      'ALTER TABLE "deck" ADD COLUMN "a" uuid; ALTER TABLE "deck" ADD CONSTRAINT "f" FOREIGN KEY ("a","team_id") REFERENCES "public"."membership"("id","team_id") ON DELETE set null;',
    ],
    [
      'a column named like a keyword',
      'ALTER TABLE "public"."deck" ADD COLUMN "drop" numeric(10, 2);',
    ],
  ])('allows %s', (_, sql) => expect(needsReview(sql)).toBe(false))

  it.each([
    ['drop table', 'DROP TABLE "deck";'],
    ['drop column', 'ALTER TABLE "deck" DROP COLUMN "name";'],
    ['rename', 'ALTER TABLE "deck" RENAME COLUMN "name" TO "title";'],
    ['type change', 'ALTER TABLE "deck" ALTER COLUMN "name" SET DATA TYPE varchar(10);'],
    ['a required column with no default', 'ALTER TABLE "deck" ADD COLUMN "a" text NOT NULL;'],
    ['a drop after an added column', 'ALTER TABLE "deck" ADD COLUMN "a" int, DROP COLUMN "name";'],
    [
      'a second added column',
      'ALTER TABLE "deck" ADD COLUMN "a" int, ADD COLUMN "b" int NOT NULL;',
    ],
    [
      'a second statement without a breakpoint',
      'ALTER TABLE "deck" ADD COLUMN "a" int; DROP TABLE "match";',
    ],
    [
      'a foreign key on an existing column',
      'ALTER TABLE "deck" ADD CONSTRAINT "f" FOREIGN KEY ("team_id") REFERENCES "team"("id");',
    ],
    [
      'a second added column without a space',
      'ALTER TABLE "deck" ADD COLUMN "a" int DEFAULT 0,ADD COLUMN "b" int NOT NULL;',
    ],
    [
      'any other second action',
      'ALTER TABLE "deck" ADD COLUMN "a" int, DISABLE ROW LEVEL SECURITY;',
    ],
    [
      'a second action after a foreign key on a new column',
      'ALTER TABLE "deck" ADD COLUMN "a" uuid; ALTER TABLE "deck" ADD CONSTRAINT "f" FOREIGN KEY ("a") REFERENCES "team"("id"), DISABLE TRIGGER ALL;',
    ],
    [
      'a drop on a table that may already exist',
      'CREATE TABLE IF NOT EXISTS "deck" ("id" uuid); ALTER TABLE "deck" DROP COLUMN "name";',
    ],
    [
      'a foreign key on a column that may already exist',
      'ALTER TABLE "deck" ADD COLUMN IF NOT EXISTS "team_id" uuid; ALTER TABLE "deck" ADD CONSTRAINT "f" FOREIGN KEY ("team_id") REFERENCES "team"("id");',
    ],
    [
      'a drop on a table whose name differs only in case from a new one',
      'CREATE TABLE "Deck" ("id" uuid); ALTER TABLE "deck" DROP COLUMN "name";',
    ],
    [
      'a required column whose default is null',
      'ALTER TABLE "deck" ADD COLUMN "a" text DEFAULT NULL NOT NULL;',
    ],
    [
      'a full-match foreign key, which rejects rows the live code writes',
      'ALTER TABLE "deck" ADD COLUMN "a" uuid; ALTER TABLE "deck" ADD CONSTRAINT "f" FOREIGN KEY ("a","team_id") REFERENCES "membership"("id","team_id") MATCH FULL;',
    ],
    ['data changes', 'UPDATE "deck" SET "name" = null;'],
    ['deletes', 'DELETE FROM "match";'],
    ['a function body', 'CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ select 1 $$;'],
    ['an inline comment', 'CREATE TABLE "a" ("id" int); -- DROP'],
    ['anything it does not know', 'GRANT ALL ON "deck" TO public;'],
  ])('holds %s', (_, sql) => expect(needsReview(sql)).toBe(true))
})
