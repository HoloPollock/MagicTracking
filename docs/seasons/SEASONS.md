# Seasons: decision record

Spike [#546](https://github.com/HoloPollock/MagicTracking/issues/546) for ROADMAP M11. PRODUCT_DESIGN §9 is agreed and not reopened here: seasons are named date ranges per format, admins manage them, the logged-at date alone decides a match's season, decks carry on across seasons, and Results shows one season or all of them.

**Status: approved.** On 2026-12-24 the owner approved all five recommendations ([comment](https://github.com/HoloPollock/MagicTracking/issues/546#issuecomment-8034490386)).

| #   | Question                                  | Recommendation                                                                                       | Owner's answer       |
| --- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------- |
| 1   | Can two seasons in one format overlap?    | No                                                                                                   | Approved, 2026-12-24 |
| 2   | Does a season stay open? What about gaps? | Open until the next one starts, or until an optional last day; gap matches count only in All seasons | Approved, 2026-12-24 |
| 3   | Which timezone decides the date?          | One named timezone per team, chosen by an admin with the first season                                | Approved, 2026-12-24 |
| 4   | What do edits and deletion do to results? | Results regroup at once; no match is ever changed or deleted                                         | Approved, 2026-12-24 |
| 5   | What does Results show first?             | All seasons with no format selected; picking a format selects that format's running season           | Approved, 2026-12-24 |

The examples use one Modern team in Vancouver with these seasons:

| Season | First day  | Last day set by an admin | Runs through                      |
| ------ | ---------- | ------------------------ | --------------------------------- |
| Winter | 2027-01-04 | none                     | 2027-02-28, the day before Spring |
| Spring | 2027-03-01 | 2027-04-30               | 2027-04-30                        |
| Summer | 2027-06-01 | none                     | still open                        |

## Decisions

### 1. Overlap

- **A. No overlap within a format (recommended).** A match has at most one season.
- B. Allow overlap, for example a "Regional prep" season inside "Spring". A match then counts in both, so season totals no longer add up, and "the running season" can mean two things.

**Recommendation: A.** Seasons in different formats are independent and can cover the same dates.

**Example:** Spring runs 1 March to 30 April. Adding a Modern season that starts on 15 April is refused, and the message names Spring and its dates. A Standard season starting on 15 April is fine. The admin can first change Spring's last day to 14 April and then add the new one.

### 2. Open end, gaps, and matches before the first season

- **A. Open until the next season starts, with an optional last day (recommended).** Starting a new season ends the open one on the day before.
- B. Every season needs a last day. Admins must guess it in advance, and a forgotten extension leaves matches outside any season.
- C. No last day at all. Simplest, but a break between seasons always counts as part of the earlier one.

For a match that falls in no season (a gap, or before the first season):

- **A. It has no season and counts only in All seasons (recommended).**
- B. It joins the nearest season. That makes a season contain matches from outside its own dates.

**Recommendation: A for both.** Nothing is lost: an admin who wants gap matches in a season moves that season's dates.

**Example:** a Modern match logged on 20 February is in Winter. One logged on 10 May is in the gap after Spring, so it shows under All seasons and under no single season. The same goes for one logged on 20 December 2026, before Winter. If an admin clears Spring's last day, Spring runs through 31 May and the 10 May match is in it.

### 3. Timezone

- **A. One named timezone per team, such as `America/Vancouver` (recommended).** Everyone in the team sees the same season totals.
- B. UTC for everyone. No setting, but in Vancouver a season would change at 5 p.m., in the middle of an evening's testing.
- C. The viewer's own timezone. Two teammates could see different totals for the same season.

**Recommendation: A.** The form for a team's first season asks for it, filled in with the admin's own browser timezone and visible, so nobody has to know the name. There is no silent default. An admin can change it later, which moves every season boundary (decision 4 applies).

**Example, midnight between Winter and Spring in Vancouver:**

| Logged at (Vancouver) | Stored time (UTC)      | Season |
| --------------------- | ---------------------- | ------ |
| 28 February, 23:59:59 | `2027-03-01T06:59:59Z` | Winter |
| 1 March, 00:00:00     | `2027-03-01T07:00:00Z` | Spring |

**Daylight saving:** a named timezone carries its own clock changes, so a date always starts at local midnight. A fixed offset such as UTC−5 would be an hour out for part of the year. In New York, 1 November 2026 is 25 hours long (`04:00Z` to `05:00Z` the next day) and 14 March 2027 is 23 hours long (`05:00Z` to `04:00Z` the next day). Each still belongs wholly to its own date. Vancouver no longer changes its clocks and stays at UTC−7.

### 4. Changing, renaming, or deleting a season

No season is stored on a match, so every report works out the season when it is opened.

| Admin's change                   | What happens                                                                                             | Example                                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Adds one that starts in the past | Matches already logged from that day on move into it                                                     | Adding Spring on 5 March with first day 1 March: matches from 1–5 March move from Winter to Spring |
| Changes dates (or zone)          | Matches regroup at once, past ones included. A change that would overlap is refused                      | Spring's first day moves to 8 March: matches from 1–7 March move from Spring to Winter             |
| Renames                          | Only the label changes. Saved links keep working                                                         | On 10 April "Spring" becomes "Spring RCQ": still 1 March to 30 April, same totals                  |
| Deletes                          | The season goes; its matches stay. They join the earlier season if that one is open, otherwise no season | Deleting Spring: Winter runs through 31 May, so March and April matches count in Winter            |

- **A. Allow all three, with a confirmation when dates change, a season is deleted, or a new one starts in the past (recommended).** A mistake is easy to undo: put the dates back, or add the season again with the same dates, and the totals return exactly.
- B. Lock a season once it has ended. Reports from a finished season could never move, but a typo in its dates could never be fixed either.

**Recommendation: A.** The confirmation says that results will regroup and that no matches are deleted. A saved link to a deleted season says the season no longer exists and offers All seasons.

### 5. What Results shows first

- **A. All seasons when no format is selected; picking a format also selects its running season (recommended).**
- B. Always All seasons, until someone picks a season. Never surprising, but the current season is one step further away for everyone, every time.
- C. The running season of every format, even with no format selected. Each format has its own dates, so the total would mix different periods under one number.

**Recommendation: A.** Results opens with no format selected today, so it opens the way it does now. The selected season is always named next to the results, with All seasons one tap away, so a smaller number is never unexplained.

**Example, on 15 March 2027:**

- Sam opens Results: all formats, all seasons, as today.
- Sam picks Modern: Results shows "Modern · Spring".
- Sam switches to Standard, which has no seasons: "Standard", with every Standard match.
- On 10 May, in the gap, picking Modern shows "Modern" with all seasons, because none is running.

The season goes in the URL as its id, and a URL without one always means all seasons. A shared link therefore shows the same season later, even after the next one starts.

## How to build it

### Table

One new table and one nullable column. No match, deck, or existing row changes.

```sql
CREATE TABLE "season" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "team_id" uuid NOT NULL REFERENCES "team"("id") ON DELETE restrict,
  "format" text NOT NULL REFERENCES "format"("key") ON DELETE restrict,
  "name" text NOT NULL,            -- 1–40 characters
  "starts_on" date NOT NULL,
  "ends_on" date,                  -- last day, included; null = open
  "version" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  UNIQUE ("team_id", "format", "starts_on"),
  CHECK (char_length("name") BETWEEN 1 AND 40),
  CHECK ("ends_on" >= "starts_on")
);
ALTER TABLE "team" ADD COLUMN "time_zone" text;
```

- **The last day is worked out, not copied.** A season's real last day is the earlier of `ends_on` and the day before the next season in that team and format (`least(ends_on, lead(starts_on) OVER (PARTITION BY team_id, format ORDER BY starts_on) - 1)`). Starting a season therefore never edits the previous one, and deleting it reopens the previous one.
- **Empty teams:** the purge (`server/services/purge.ts`, MULTI_TEAM §5a) must delete the team's seasons before the team, or the foreign key makes the whole cleanup fail for that team.
- **Personal data:** the table holds no member id. The season name is text an admin types, and the team's timezone starts from an admin's browser, so it hints at where they are. Both need a row in `docs/privacy/DATA_DECISIONS.md` in the same PR.

### Two admins saving at once

Every season write (create, edit, delete) runs in one transaction that first locks the team row with `SELECT … FOR NO KEY UPDATE`, then reads that format's seasons, checks the result, and writes. Setting the timezone is one `UPDATE` of the team row, which takes the same lock. The second admin waits, sees the first one's change, and is refused if the two now overlap.

- The check is one rule: with the change applied and the seasons sorted by first day, each `ends_on` must be before the next first day.
- The lock doesn't slow anyone logging a match: `FOR NO KEY UPDATE` doesn't conflict with the lock a match's foreign key takes on the team row. A plain `FOR UPDATE` would.
- The database is the backstop. Two seasons can't share a first day (`UNIQUE`), and the worked-out last day always stops before the next season, so a match can't count in two seasons even if the service check had a bug.
- An edit or delete carries `version`; a stale one gets `stale_edit`, as for matches and decks.

A Postgres exclusion constraint on a date range would also work, but it needs the `btree_gist` extension. That is more than a new table or nullable column, and `scripts/ops/pending-migrations.ts` holds it for a manual run. The lock needs neither.

### Endpoints

All under `/api/v1/teams/:teamId`, all behind `requireFlag('seasons')`. Membership comes from the path as for every team route, and another team's season id is a 404.

| Route                 | Who        | Notes                                                                                                                                                           |
| --------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /seasons`        | any member | `{ timeZone, seasons }`. Each season has its format, name, `startsOn`, `endsOn`, worked-out `lastDay`, `status` (`upcoming`, `running`, `ended`), and `version` |
| `POST /seasons`       | admin      | `{ format, name, startsOn, endsOn? }`. Refused with `time_zone_required` if the team has no timezone yet                                                        |
| `PATCH /seasons/:id`  | admin      | name and dates, with `version`. The format can't change                                                                                                         |
| `DELETE /seasons/:id` | admin      | with `version`                                                                                                                                                  |
| `PUT /time-zone`      | admin      | `{ timeZone }`. Must be a name in the database's own `pg_timezone_names`, because Postgres silently accepts made-up zones such as `FOO+5`                       |

`season_overlap` and `time_zone_required` are field errors on `validation_failed` (422), so no new top-level error code is needed. The server works out `lastDay` and `status`, so the browser never does timezone arithmetic.

### Report filter

`season=<id>` joins the shared report filters, so the summary, matchups, players, and recent matches all follow it from one place (`server/db/queries/filtered-matches.ts`). It adds the season's format and the condition below. A season sent with a different `format` therefore matches nothing, as a deck from another format does today; Results never sends that, because changing or clearing the format drops the season.

```sql
(match.logged_at AT TIME ZONE team.time_zone)::date BETWEEN season.starts_on AND <worked-out last day, if any>
```

- Turning the match's time into a local date is always exact. The reverse, turning a season's date into a moment, is ambiguous in zones that change their clocks at midnight, such as Havana.
- This can't use an index on `logged_at`, which is fine at a team's size: the summary, matchups, and players already read every matching row, and the paged recent list would at worst walk past the newer ones. Revisit it only if a measured report is slow.
- With the flag off, a request that sends `season` gets a 404. Requests without it are unchanged.

### What was tested

On a local Postgres 16, with the table above: the midnight and daylight-saving examples in decision 3; the worked-out last days in the example table; deleting Spring reopening Winter; both database checks refusing bad rows; `FOO+5` accepted by Postgres but missing from `pg_timezone_names`; and, while one admin's transaction held the lock, a match insert going straight through and a second admin waiting. `statementsToReview` (`scripts/ops/pending-migrations.ts`) holds nothing in this migration and does hold `CREATE EXTENSION btree_gist`.

**Not tested:** the timezone data on Neon. British Columbia's change is recent, so a database with older data would put Vancouver's winter midnight an hour out. Before the flag goes on, Ops should run `SELECT timestamptz '2026-12-23T07:30Z' AT TIME ZONE 'America/Vancouver'` on staging and production. The right answer is `2026-12-23 00:30:00`; `2026-12-22 23:30:00` means the data is old.

## Ticket split for M13

Everything is behind the `seasons` flag, declared in ticket 1.

1. **BE (S): table, contracts, and flag.** The migration above, the `seasons` flag, `shared/contracts/seasons.ts`, the purge step, and the privacy row. Tests: the database checks, and an emptied team with seasons is purged.
2. **BE (M): manage seasons.** The five endpoints, the overlap rule as a pure function in `shared/domain`, and the lock. Tests: every example in decisions 1, 2, and 4; two admins saving at once; member and other-team access; stale version; flag off. Needs 1.
3. **BE (S): season report filter.** Tests: both sides of midnight in Vancouver, both New York clock changes, a gap, before the first season, all four reports agreeing, another team's season id, flag off. Needs 1.
4. **Design (M): season management and the Results filter.** Includes no seasons, the first season with its timezone, a gap, a season with no matches, the overlap message, the confirmations, and a deleted season's link. Needs these decisions only.
5. **FE (M): season management for admins.** Needs 2 and 4.
6. **FE (M): season filter on Results.** The filter in the URL and report keys, and the starting choice from decision 5. Changing format drops the season, and so does the flag being off, so an old link still opens. Needs 2, 3, and 4.

The Neon timezone check goes on the Ops ticket that turns the flag on for staging (M14).
