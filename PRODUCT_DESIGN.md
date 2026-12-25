# Team Magic: The Gathering Match Tracker

Product and design baseline — November 15, 2026

Status: agreed product/design baseline for P0. No implementation has begun. Completed-match validation and two-sided 95% Wilson confidence intervals are confirmed. Later-release details remain deferred, and the proposed logging-speed target still needs validation with teammates.

## 1. Problem and goals

The team currently tracks testing in spreadsheets, but recording matches often takes enough effort that players skip it. The primary goal is consistent logging through a fast, simple flow. The secondary goal is useful personal and team reporting: understanding deck performance, opposing matchups, and differences among teammates.

Speed of entry takes priority over collecting additional detail. Optional information stays out of the normal logging flow.

Routine logging in under 15 seconds is a proposed design target, not a validated requirement. Validate the flow with real teammates before treating that number as a success threshold. Adoption means players consistently record their testing; detailed analytics are useful only after that happens.

## 2. Release scope

### P0

- A mobile-friendly website that also works on desktop.
- One deployment serves one team today; several independent teams, which anyone signed in can create, are approved and being built behind a feature flag ([#431](https://github.com/HoloPollock/MagicTracking/issues/431), see §4 Teams).
- Launch formats: Modern, Standard, and Pioneer.
- Google and Discord sign-in; each player uses one provider.
- Member, team sharer, and admin roles, with invite-link onboarding.
- Saved decks and manually maintained, format-specific archetypes.
- Fast logging of completed best-of-three matches, including draws.
- Optional ordered game results and optional notes.
- Match editing/deletion by the reporting player.
- Personal and team match reporting, including confidence intervals on player and team summaries.
- Deck archiving and removal of team access while retaining history.
- Automatic logged-at timestamps.

P0 starts with fresh data. Importing spreadsheet history is not required.

### P0.5

- Seasons based on format-specific date ranges.
- Optional platform: Paper, Magic Online, Magic Arena.
- Optional play context: Testing, League or ladder, or Tournament. Platform and play context carry over to the next match until 12 hours pass without a save.
- Optional game-one On the play / On the draw selection, with an explicit unspecified state. It is offered for match-only results too, and cleared after every save.
- Results can be filtered by platform and by play context.

These additions must remain optional. Older records remain unspecified for information that was not collected.

### P1 and later

- Linking or reconciling teammate reports of the same match.
- Deck revisions, revision comparisons, and Moxfield links/imports.
- Exploring internet-sourced archetypes and automatic duplicate detection/merging.
- Game-result breakdowns and richer analytics; release priority is not yet assigned.
- Backdating matches, account-provider linking, permanent member-data erasure, and historical imports; release priorities are not yet assigned.

## 3. Navigation and primary logging experience

The app opens directly to the match logger after sign-in and team access are established. Results are available through clear secondary navigation. Deck management and team administration have their own secondary destinations.

The normal logging flow is:

1. Use the remembered saved deck, or select another owned deck.
2. Select the opponent's archetype from suggestions for that deck's format.
3. Enter ordered game results, or switch to a match-only result.
4. Save the completed match.

The selected saved deck persists across entries and visits until the player changes it. Its format determines the match format automatically; there is no separate format override.

After a successful save, retain the selected deck and clear the opponent, results, and note for the next entry. Show a clear save acknowledgement. Preserve the entered information if saving fails so the player can retry.

Existing decks and archetypes should be selectable without typing. Search is available for longer lists.

### Opponent selection

- No opponent archetype is preselected.
- Suggest existing archetypes as the player types.
- A missing known archetype can be created immediately without leaving the logging flow; it becomes available to the team in that format.
- Unknown is an explicit secondary choice outside the main suggestions.
- Opponent decklists are not collected.
- The normal path should produce useful matchup data while allowing an honest Unknown result.

### Optional note

Provide a collapsed Add note section. Notes are hidden until expanded, optional, and editable afterward. They follow match visibility: teammates can read them, while only the match owner can edit them.

## 4. Team access and permissions

All active members can view the team's matches, saved decks, and results. Each player can edit/delete their own matches and manage their own saved decks. Other players' data is read-only, including for admins; admin privileges concern team access and shared taxonomy rather than editing teammates' match reports.

| Capability | Member | Team sharer | Admin |
| --- | --- | --- | --- |
| View team matches, decks, and results | Yes | Yes | Yes |
| Manage own matches and decks | Yes | Yes | Yes |
| Create a missing archetype | Yes | Yes | Yes |
| Generate invite links | No | Yes | Yes |
| Revoke invite links | No | Own links | Any link |
| Assign roles and remove member access | No | No | Yes |
| Rename or merge archetypes | No | No | Yes |
| Manage seasons when released | No | No | Yes |

The person who creates a team is its first admin. New invitees join as regular members; an admin can promote them afterward. The team sharer's only additional area of permission is inviting members, including managing their own invite links.

### Teams

Any signed-in user can create a team and becomes its admin; each user can have at most three teams they created and still belong to (leaving a team, or being removed from it, frees a slot). A person can belong to several teams, with a separate role and display name in each, and switches between them. Each team's matches, decks, archetypes, results, invites, and admin powers stay inside that team: an admin of one team has no rights in another. Any member can leave a team, except its last admin while others remain. A team whose last member leaves is marked for cleanup, no longer shows anywhere, and is deleted with all its data 30 days later. Someone signed in without any team sees a page to create one or open an invite link. Decisions and the build plan: [docs/teams/MULTI_TEAM.md](./docs/teams/MULTI_TEAM.md) ([#431](https://github.com/HoloPollock/MagicTracking/issues/431), [#440](https://github.com/HoloPollock/MagicTracking/issues/440)).

### Sign-in

Offer Google and Discord sign-in. A player chooses one provider for P0. Linking both providers to one account and switching providers are deferred. Provider choice must be explained clearly during onboarding to reduce accidental creation of separate accounts.

### Invitations

- Discord-style links that the inviter copies and sends through their preferred channel.
- Reusable by multiple invitees while valid.
- Expire after seven days by default.
- A non-expiring option is available.
- Revoked or expired links cannot grant access.
- Each link joins one team. Joining a second team works the same way as the first.
- New members give their own name (1–40 characters) for that team when they join, and can change it later; nobody renames another member ([#222](https://github.com/HoloPollock/MagicTracking/issues/222)).

### Removing members

Removing a member revokes team access while preserving saved decks and match history. Retained data remains available to the team and identifies the player as a former member. On request, an operator can erase a member's sign-in identity: their login data is deleted and they appear as "Former member", while their matches and decks stay so teammates' history is intact (#232 2A). A self-service delete is a future feature.

## 5. Saved decks and shared archetypes

A saved deck contains a required name, format, and shared archetype. P0 does not store card lists.

Each archetype belongs to one format. Different players' saved decks can belong to the same archetype and aggregate together in reports. Names should be flexible; suggestions reduce duplicates without imposing a rigid naming system.

### Deck lifecycle and history

- Players keep the same saved deck as they make small card changes.
- Renaming a saved deck updates its displayed name throughout the app.
- A deck's format becomes fixed after its first match.
- Changing a saved deck's archetype applies to future matches. Historical matches retain their recorded archetype, subject to shared archetype rename/merge rules.
- Used decks can be archived rather than deleted. Archiving removes them from normal logging choices while retaining historical results.
- An unused deck can be deleted.
- Saved decks carry across seasons; players do not need to recreate an unchanged deck for a new season.

Future structure should accommodate archetype → saved deck → revisions. Later list changes must not rewrite historical match information. Future matches may reference specific revisions while still contributing to combined deck and archetype results.

### Shared maintenance

Only admins rename and merge archetypes. Renaming changes the shared display name. Merging preserves existing deck and match records and their source information while treating the merged archetypes as one group in reports. This is a correction to grouping, not deletion of the original testing data.

Automatic merging is outside P0.

## 6. Match and game results

P0 records completed matches only. There is no unfinished-match status or partially completed game entry.

Completed draws are valid. A completed 1–0 match can be a win, such as when time ends with that player winning. Reaching two game wins is therefore not the only valid completed score.

### Two entry modes

- **Ordered games, the default:** enter Win, Loss, or Draw for each completed game in order. Derive the match outcome from the sequence using the validation rules below.
- **Match only:** explicitly record a match Win, Loss, or Draw without game results.

Switching to match-only entry must not require fabricated game results. Match-only entries contribute to match statistics and are excluded from future game-based analysis.

A tied game sequence must not silently save as a match draw. Saving it requires explicit confirmation that the match ended in a draw. A tied sequence can otherwise mean the player omitted another game.

Store ordered games in P0 so later analysis can distinguish game one from subsequent games. Game breakdowns are deferred from the P0 results interface.

### Completed-match validation

- Drawn games may extend entry beyond three games.
- The game sequence ends immediately once either player reaches two game wins; no further games can be added. The player then saves the match through the normal save action.
- On saving a completed match, the player with more game wins is the winner, including scores such as 1–0.
- Equal game wins require explicit confirmation of a match draw.

These rules apply to completed matches. They do not introduce unfinished-match support.

## 7. Dates

Automatically record when the match is first logged. There is no date input in the normal P0 flow. Editing a record should preserve that original logged-at timestamp.

Use the logged-at date for recent-match ordering and future season assignment. Backdating is deferred. A match entered after a season boundary will belong to the newer period even if it was played earlier; this tradeoff is accepted.

## 8. Results experience

The Results page defaults to My results with a clear switch to Team results.

P0 includes:

- Match W–L–D record, win percentage, and sample sizes.
- Confidence intervals on player and team summary win percentages.
- Results grouped by saved deck or own archetype and by opposing archetype.
- Player comparisons in the team view.
- Recent matches and match details, with editing available for the viewer's own entries.
- Filters for player, format, saved deck, own archetype, and opposing archetype, as applicable to the selected view.

Use selected filters consistently for summary counts and underlying reports. General date filtering is not required for P0; season filtering arrives with seasons.

### Win-percentage definition

Win percentage = match wins ÷ (match wins + match losses).

Draws are recorded and displayed but excluded from the win-percentage denominator. For a 6–3–1 record, show 66.7%, ten total matches, and nine decisive matches. Make the denominator clear without requiring users to infer whether draws were included.

With no decisive matches, show no win-percentage estimate or confidence interval rather than 0%. Continue showing the W–L–D record and total sample size.

Use the same win-percentage definition for player, team, deck, and matchup reporting. Confidence intervals are initially limited to player and team summaries, rather than added to every deck/matchup cell.

### Confidence intervals

Use **two-sided 95% Wilson score intervals** on player and team summaries, using wins as successes and wins plus losses as the sample size. Draws contribute to neither the estimate nor its interval. Display the interval next to the summary win percentage and its decisive-match count. The Wilson method is documented in the [NIST statistical handbook](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm).

This is a descriptive binomial interval. Its applicability to team testing is limited by repeated opponents, player/deck differences, testing choices, and correlated reports. It does not account for those dependencies or establish that one player or deck is better than another. This limitation is particularly important for mirrored teammate reports. Put a concise explanation in reporting help; the logging flow needs no statistical explanation.

### Teammate matches and interpretation

Each teammate may independently log the same match from their own perspective. P0 has no linking, reconciliation, or deduplication. Team totals and player comparisons use player-reported entries. An internal match logged by both players contributes two entries.

P0.5 (#411): the logger's optional section has an "Opponent was a teammate" choice that names the teammate from the team's members. It stays optional, so a routine entry keeps the same steps. Team-view reports (the team summary, matchups, and per-player table) leave out matches with a teammate opponent by default, with a visible "Include games between teammates" switch and a count of the matches left out. Personal (My) reports are unchanged and always count every own match. Both teammates' entries now name each other, but linking or merging them stays P1.

Make that reporting basis visible. Do not label the report count as a count of unique real-world matches or imply that all reports are statistically independent.

Always show sample sizes alongside percentages. Results reflect the team's recorded testing, including player experience, opponent strength, and matchup selection; they are not an unbiased estimate of the wider metagame.

## 9. Seasons: agreed P0.5 direction

- Seasons are named, format-specific date ranges, created around the beginning of a testing season.
- Admins manage them.
- Match membership is determined automatically from the logged-at date; there is no per-match season selection.
- Saved decks persist across seasons.
- Results can be viewed for one season or across all seasons.

The owner approved these rules on 2026-12-24; [docs/seasons/SEASONS.md](./docs/seasons/SEASONS.md) has the reasons and examples:

1. **No overlap.** Two seasons in the same format never cover the same day. Seasons in different formats are independent.
2. **Open until the next one.** A season runs until the day before the format's next season starts, or until an optional last day. A match in a gap, or before the first season, counts only in All seasons.
3. **One timezone per team.** It decides which day a match falls on. An admin chooses it with the team's first season. Changing it later moves every season's boundaries, so past results can regroup.
4. **Changes regroup results at once.** Adding, editing, or deleting a season never changes or deletes a match. A confirmation says so when dates change, a season is deleted, or a new one starts in the past.
5. **Results opens on All seasons.** Picking a format also picks that format's running season, if there is one.

## 10. Product acceptance criteria

Before P0 is considered ready:

- On mobile and desktop, an authenticated member lands on the logger with their remembered active deck available.
- A routine entry needs only opponent selection, result entry, and saving; existing selections do not require typing.
- Selecting a deck restricts opponent suggestions to its format.
- Unknown and inline creation of missing archetypes both work without abandoning the match.
- Saving clears match-specific fields, retains the deck, and acknowledges success; a failed save preserves the entry.
- Game-based and match-only reporting both work, and a tied game sequence requires draw confirmation.
- Drawn games can extend a sequence beyond three entries, and no games can be added after either player reaches two game wins. Completed scores with fewer wins, such as 1–0, remain valid.
- Notes remain optional and collapsed by default.
- Teammates can read shared data, while ownership limits editing and deletion.
- Archetype maintenance, invitations, and role management respect the agreed permission model.
- Archived decks and removed members retain their historical results.
- Win percentages exclude draws, expose sample sizes, and handle no decisive matches correctly.
- Player/team summaries include two-sided 95% Wilson confidence intervals calculated from decisive matches.
- Team reporting identifies player-reported totals and the possibility of two entries for one teammate match.
- No game-breakdown, season-selection, platform, context, or play/draw fields clutter the P0 logging flow.

## 11. Remaining validation and later design

There are no outstanding P0 product decisions from this discussion. Validate the proposed logging-speed target through use by teammates. The season rules are agreed in §9. Detailed design for other later-release features remains deferred to those releases.

Other implementation choices can follow this product baseline. They should preserve the agreed entry flow and release boundaries rather than introduce more required logging fields.
