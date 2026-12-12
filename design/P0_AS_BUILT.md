# P0 as built

How P0 actually looks and reads at go-live (2026-12-12), so P0.5 design starts from what shipped rather than from the mockups (ROADMAP M10, #320). The design system itself is unchanged by this record: [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) is still the rule book.

**How the screenshots were taken.** Every screenshot comes from the production frontend at `https://mtgmatchtracking.net` on 2026-12-12, at 390×844 (mobile) and 1280×800 (desktop), light theme, full page. Nobody signed in. Playwright served every `/api/**` request (including `/api/auth/**`) from a stub with synthetic data (team "Team Thursday"; members Sam, Alex, Jordan, Riley, Casey), with each response checked against the shared API contracts. This is the same approach the M9 acceptance specs use (`tests/e2e/logger-stub.ts`). So the HTML, CSS and JavaScript are exactly what production serves, no request reached production's API, and no real personal data appears.

On tall pages (results, privacy), the desktop full-page shots show the sidebar only 800px tall with blank space below it. The sidebar is as tall as the viewport, and a full-page capture stretches the page around it. In a browser it fills the window while you scroll. In the same way, on tall mobile pages (results, team) the fixed bottom tab bar is drawn where the first screen ends (844px down), over a table row. In a browser it stays at the bottom of the window, and the page has room to scroll past it. The recent-matches table on mobile scrolls sideways ("Swipe sideways"), so its last columns are cut off by design. The privacy page shows the published privacy contact address, which is part of the approved page (#268), not test data.

## Screens

One entry per route in `src/router/index.ts`. `/join/<anything>` redirects to `/join`, so it has no entry of its own.

| Route               | Screen                       | State shown                                                                                 | Mockup                                                                                               | Mobile (390)                                                               | Desktop (1280)                                                              |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `/`                 | Log a match                  | Admin; remembered deck "My Energy", Modern catalog                                          | [31-logger](./mockups/31-logger.html)                                                                | [logger](./screenshots/320-as-built-logger-mobile.png)                     | [logger](./screenshots/320-as-built-logger-desktop.png)                     |
| `/results`          | Results                      | 12–10–1 summary, matchups by deck and opponent, 7 recent matches (one draw, one match only) | [43-results](./mockups/43-results.html)                                                              | [results](./screenshots/320-as-built-results-mobile.png)                   | [results](./screenshots/320-as-built-results-desktop.png)                   |
| `/matches/:id`      | Match details                | Own match, Win–Loss–Win, with a note                                                        | [71-match](./mockups/71-match.html)                                                                  | [match](./screenshots/320-as-built-match-mobile.png)                       | [match](./screenshots/320-as-built-match-desktop.png)                       |
| `/decks`            | Decks                        | 3 own decks (1 archived) and 2 teammate decks                                               | [30-decks](./mockups/30-decks.html), [121-decks-states](./mockups/121-decks-states.html)             | [decks](./screenshots/320-as-built-decks-mobile.png)                       | [decks](./screenshots/320-as-built-decks-desktop.png)                       |
| `/team`             | Team                         | Admin; 3 active members, 1 removed, 2 invite links                                          | [95-team](./mockups/95-team.html), [228-your-name](./mockups/228-your-name.html)                     | [team](./screenshots/320-as-built-team-mobile.png)                         | [team](./screenshots/320-as-built-team-desktop.png)                         |
| `/admin/archetypes` | Archetypes (admin)           | Modern catalog, one archetype with a merged alias                                           | [95-admin-archetypes](./mockups/95-admin-archetypes.html)                                            | [admin-archetypes](./screenshots/320-as-built-admin-archetypes-mobile.png) | [admin-archetypes](./screenshots/320-as-built-admin-archetypes-desktop.png) |
| `/login`            | Sign in                      | Signed out                                                                                  | [17-sign-in](./mockups/17-sign-in.html), [329-sign-in-wordmark](./mockups/329-sign-in-wordmark.html) | [login](./screenshots/320-as-built-login-mobile.png)                       | [login](./screenshots/320-as-built-login-desktop.png)                       |
| `/join`             | Join (no invite in the link) | Signed out, no invite token: "Open your invite link again"                                  | [17-sign-in](./mockups/17-sign-in.html)                                                              | [join](./screenshots/320-as-built-join-mobile.png)                         | [join](./screenshots/320-as-built-join-desktop.png)                         |
| `/join#<token>`     | Join (valid invite)          | Signed out, valid invite: "Join Team Thursday"                                              | [17-sign-in](./mockups/17-sign-in.html), [228-your-name](./mockups/228-your-name.html)               | [join-valid](./screenshots/320-as-built-join-valid-mobile.png)             | [join-valid](./screenshots/320-as-built-join-valid-desktop.png)             |
| `/access-required`  | Access required              | Signed in, not on the team: "You're not on the team yet"                                    | [17-sign-in](./mockups/17-sign-in.html)                                                              | [access-required](./screenshots/320-as-built-access-required-mobile.png)   | [access-required](./screenshots/320-as-built-access-required-desktop.png)   |
| `/privacy`          | Privacy (public)             | Signed out                                                                                  | [268-privacy](./mockups/268-privacy.html)                                                            | [privacy](./screenshots/320-as-built-privacy-mobile.png)                   | [privacy](./screenshots/320-as-built-privacy-desktop.png)                   |
| any other path      | Page not found               | Signed in                                                                                   | None; copy from DESIGN_SYSTEM §8 "Fixed error text"                                                  | [not-found](./screenshots/320-as-built-not-found-mobile.png)               | [not-found](./screenshots/320-as-built-not-found-desktop.png)               |

Not captured: the Team results tab on `/results`, and the Pioneer and Standard tabs on `/admin/archetypes`. They use the same layout as the screens above.

## Design-system changes in P0

Every change to `DESIGN_SYSTEM.md`, `tokens.css` and `components.css` from the first proposal to go-live:

| Date       | PR                                                            | Change                                                                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-02 | [#11](https://github.com/HoloPollock/MagicTracking/pull/11)   | Initial system: tokens for light and dark, type, spacing, components and the component sheet. An accessibility pass in the same PR raised the target to WCAG 2.2 AA, set 44px targets, a skip link, a single h1, an `inert` pending lock and no timed success message. |
| 2026-12-03 | [#104](https://github.com/HoloPollock/MagicTracking/pull/104) | New `components.css`: the global primitives (buttons, alerts, inputs, segmented control, skeleton…), shared by the app and every mockup.                                                                                                                               |
| 2026-12-03 | [#113](https://github.com/HoloPollock/MagicTracking/pull/113) | Busy secondary button and large spinner added to `components.css`.                                                                                                                                                                                                     |
| 2026-12-05 | [#276](https://github.com/HoloPollock/MagicTracking/pull/276) | Privacy hint on the note field: "Teammates can read notes. Only you can edit them. Don't include opponents' names…".                                                                                                                                                   |
| 2026-12-05 | [#278](https://github.com/HoloPollock/MagicTracking/pull/278) | Pre-launch copy pass: copy rules, the "Words we use" list and the fixed error text table (§8).                                                                                                                                                                         |
| 2026-12-07 | [#331](https://github.com/HoloPollock/MagicTracking/pull/331) | Wordmark and sign-in provider buttons (Google, Discord), in the system and in `components.css`.                                                                                                                                                                        |
| 2026-12-07 | [#337](https://github.com/HoloPollock/MagicTracking/pull/337) | Google "G" as a raster image so Safari draws it.                                                                                                                                                                                                                       |
| 2026-12-08 | [#355](https://github.com/HoloPollock/MagicTracking/pull/355) | System marked as owner-approved.                                                                                                                                                                                                                                       |

No colour, type or spacing token changed after the initial system.

## Copy word list

The shipped UI uses the word list in [DESIGN_SYSTEM §8 "Words we use"](./DESIGN_SYSTEM.md#words-we-use), unchanged since #278. The #353 copy sweep ([#359](https://github.com/HoloPollock/MagicTracking/pull/359), [#366](https://github.com/HoloPollock/MagicTracking/pull/366); mockups in [#360](https://github.com/HoloPollock/MagicTracking/pull/360), [#364](https://github.com/HoloPollock/MagicTracking/pull/364)) brought the app and mockups in line with it. The terms that matter most:

| Use                        | Don't use                                   |
| -------------------------- | ------------------------------------------- |
| match, game                | result, entry, record; round                |
| Win, Loss, Draw            | W/L/D on its own, outside the record column |
| match only                 | match result mode                           |
| log a match, Log (the tab) | the logger, record a match                  |
| deck, archetype            | list, decklist; deck type                   |
| Unknown archetype          | Unknown (alone), Unknown opponent           |
| decisive matches           | Decisive (alone), games played              |
| reports (team totals)      | matches (in team totals)                    |
| team, member, teammate     | group, club; user                           |
| player (results only)      | member (in results tables)                  |
| admin, team sharer, member | owner (for a role)                          |
| invite link                | invitation, invite (as a noun)              |
| Sign in, Sign out          | Log in, Log out, Login                      |

## Accessibility status

axe-core 4.10.2, rules tagged `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa`, run on the production pages above (same capture, 2026-12-12):

| Screen           | 390px        | 1280px       |
| ---------------- | ------------ | ------------ |
| Log a match      | 0 violations | 0 violations |
| Results          | 0 violations | 0 violations |
| Match details    | 0 violations | 0 violations |
| Decks            | 0 violations | 0 violations |
| Team             | 0 violations | 0 violations |
| Archetypes       | 0 violations | 0 violations |
| Sign in          | 0 violations | 0 violations |
| Join (no invite) | 0 violations | 0 violations |
| Join (valid)     | 0 violations | 0 violations |
| Access required  | 0 violations | 0 violations |
| Privacy          | 0 violations | 0 violations |
| Page not found   | 0 violations | 0 violations |

axe covers only the automatable checks. The design system's other rules (keyboard order, focus return from sheets, live-region announcements, 200% zoom) are checked by the e2e suite and by QA on each PR, not by this record.

## Differences from mockups

What ships differently from its merged mockup, with the reason. Differences that were later fixed, or that the mockups caught up with (for example the #353 copy sweep, the results deck picker #214, `/join#<token>` links and mobile Sign out), are left out.

| Screen          | What ships                                                                                                                                                    | Mockup shows                 | Reason                                                                             | Link                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Log a match     | Leaving with unsaved input shows the browser's own "Leave site?" prompt                                                                                       | Nothing for this case        | No design existed; the browser prompt is the only way to warn on tab close         | [#127](https://github.com/HoloPollock/MagicTracking/pull/127)                                                                |
| Log a match     | The Draw game chip's shape is slightly different                                                                                                              | Mockup 31's dashed chip      | Minor; left as is in the PR                                                        | [#118](https://github.com/HoloPollock/MagicTracking/pull/118)                                                                |
| Results         | The opponent filter in the URL is `opponentArchetype=`                                                                                                        | Notes say `opponent=`        | Keeps one parser over the shared report-filter contract                            | [#181](https://github.com/HoloPollock/MagicTracking/pull/181)                                                                |
| Results         | A link with invalid filters shows an info alert, "Some filters were removed"                                                                                  | Nothing for this case        | No design existed                                                                  | [#181](https://github.com/HoloPollock/MagicTracking/pull/181)                                                                |
| Results         | Player names appear in full                                                                                                                                   | First names only             | Declined in the PR; no reason recorded                                             | [#182](https://github.com/HoloPollock/MagicTracking/pull/182)                                                                |
| Results         | Recent matches end with a "Load more" button, and "Couldn't load more matches." with Try again on failure                                                     | A fixed list                 | The match list is paged by cursor                                                  | [#182](https://github.com/HoloPollock/MagicTracking/pull/182)                                                                |
| Match details   | Dates follow the viewer's locale (a US browser shows "Dec 2, 2026, 8:10 PM")                                                                                  | en-GB dates                  | Deliberate: dates are formatted for the person reading them                        | [#211](https://github.com/HoloPollock/MagicTracking/pull/211), [#224](https://github.com/HoloPollock/MagicTracking/pull/224) |
| Decks           | The deck sheet has no lock icon on a locked format, a check (not archive box) on the archive notice, no (i) on the rename note, and no icon on "Archive deck" | Those icons                  | Out of scope for the sheet PR; offered as a follow-up                              | [#209](https://github.com/HoloPollock/MagicTracking/pull/209)                                                                |
| Access required | No "Signed in with Google" line                                                                                                                               | The provider used to sign in | No API response says which provider the session used                               | [#154](https://github.com/HoloPollock/MagicTracking/pull/154)                                                                |
| Join            | After a reload without the token, "Open your invite link again"                                                                                               | Nothing for this case        | The token lives in the URL fragment and is removed once read, so a reload loses it | [#154](https://github.com/HoloPollock/MagicTracking/pull/154), [#212](https://github.com/HoloPollock/MagicTracking/pull/212) |
| Join            | A failed join reuses the error alert with a primary "Try again"                                                                                               | No join-failed section       | No design existed                                                                  | [#226](https://github.com/HoloPollock/MagicTracking/pull/226)                                                                |
| Archetypes      | Merging into a name from another format says "No Pioneer archetype matches “X”." without naming the other format                                              | Not covered                  | Naming it would mean loading every format's catalog for one message                | [#227](https://github.com/HoloPollock/MagicTracking/pull/227)                                                                |
| Archetypes      | Three merge refusals ("in another format", "into itself", "already merged") have their own messages                                                           | Not covered                  | No design existed; copy follows the mockup's tone                                  | [#227](https://github.com/HoloPollock/MagicTracking/pull/227)                                                                |
| Archetypes      | While loading, the description and format switch stay above the skeleton, and the switch works                                                                | Not specified                | Lets an admin switch format without waiting                                        | [#227](https://github.com/HoloPollock/MagicTracking/pull/227)                                                                |
| Team, Join      | Renaming yourself has text only for a connection failure; other failures use the fixed error text                                                             | Only a connection error      | Specific copy for refusals and rate limits was left for later                      | [#246](https://github.com/HoloPollock/MagicTracking/pull/246)                                                                |

Candidates for P0.5 design tickets: the logger's unsaved-input prompt, the deck sheet icons, and the results "Load more" and invalid-filter states, all shipped without a design.
