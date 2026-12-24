# MagicTracking design system

Status: **approved by the owner.** Changes to brand, colour, typography or overall visual direction still need the owner (agents/README.md §5).

- Tokens: [`tokens.css`](./tokens.css) (the frontend imports this file; components use only these custom properties).
- Living reference: [`mockups/2-design-system.html`](./mockups/2-design-system.html), with every component and its states.
- Screenshots: [`screenshots/2-design-system-*`](./screenshots/).

Product rules in [PRODUCT_DESIGN.md](../PRODUCT_DESIGN.md) take precedence over anything here.

## 1. Principles

1. **Logging speed first.** A routine entry is deck (remembered) → opponent → results → Save: 4–5 taps and no typing. Anything optional is collapsed (PRODUCT_DESIGN §1, §3).
2. **One column, flow order.** The logger reads top to bottom in the order the player thinks. Save is always last and full width.
3. **Big, honest result controls.** Win / Loss / Draw are the largest targets on screen and read without colour.
4. **Quiet chrome, loud data.** Neutral greys and one blue accent. Green, red and amber are reserved for results and status, so they keep their meaning.
5. **Numbers with their denominators.** Every percentage sits next to its record and sample size. No decisive matches means no percentage, never 0%.
6. **Original look.** No card art, mana symbols, or other game branding.

## 2. Colour

All colours are semantic tokens (`--mt-color-*`) with light and dark values. Dark mode follows `prefers-color-scheme`, and `<html data-theme="light|dark">` can force either.

| Token                              | Light                             | Dark                              | Use                                                   |
| ---------------------------------- | --------------------------------- | --------------------------------- | ----------------------------------------------------- |
| `bg`                               | `#f5f6f8`                         | `#0e1116`                         | Page background                                       |
| `surface`                          | `#ffffff`                         | `#161a22`                         | Cards, inputs, buttons                                |
| `surface-sunken`                   | `#eceef2`                         | `#0b0d12`                         | Segmented track, table header, skeletons, info alerts |
| `surface-raised`                   | `#ffffff`                         | `#1e232d`                         | Sheets, popovers, selected segment                    |
| `border`                           | `#d3d8e0`                         | `#2c323e`                         | Dividers, card outlines (decorative)                  |
| `border-strong`                    | `#737c8c`                         | `#737c8e`                         | Control outlines (≥ 3:1)                              |
| `text`                             | `#151922`                         | `#e7eaf0`                         | Primary text                                          |
| `text-muted`                       | `#485061`                         | `#b2b8c5`                         | Labels, help text                                     |
| `text-subtle`                      | `#5c6474`                         | `#9aa1af`                         | Placeholders, captions                                |
| `accent`                           | `#2c4ec2`                         | `#8fa3ff`                         | Primary button, focus, selection                      |
| `accent-soft` / `accent-text`      | `#e7ecfb` / `#2541a8`             | `#1e2645` / `#a9b8ff`             | Selected rows, active nav, links                      |
| `win` / `win-soft` / `win-text`    | `#17713a` / `#e2f2e7` / `#115a2c` | `#5fcf8a` / `#11301e` / `#84dea6` | Win, success                                          |
| `loss` / `loss-soft` / `loss-text` | `#b3261e` / `#fbe8e7` / `#8c1d17` | `#ff8a80` / `#3a1514` / `#ffaca5` | Loss, errors                                          |
| `draw` / `draw-soft` / `draw-text` | `#85570a` / `#f9efda` / `#6b4508` | `#f0c25a` / `#33280e` / `#f4cf7c` | Draw, warnings                                        |

`success`, `danger` and `warning` tokens alias the win, loss and draw families. Each solid colour has an `on-*` text colour for text placed on it.

### Measured contrast (WCAG 2.1)

| Pair                                | Light           | Dark             |
| ----------------------------------- | --------------- | ---------------- |
| text on surface                     | 17.6            | 14.5             |
| text-muted on surface               | 8.1             | 8.8              |
| text-subtle on surface-sunken       | 5.1             | 7.5              |
| border-strong on surface (non-text) | 4.2             | 4.2              |
| on-accent on accent                 | 7.1             | 8.0              |
| on-win / on-loss / on-draw on solid | 6.1 / 6.5 / 6.2 | 9.3 / 8.1 / 10.2 |
| win/loss/draw-text on soft          | 7.2 / 7.7 / 7.4 | 8.9 / 9.0 / 9.7  |

Every text pair meets AA (4.5:1) and every control boundary meets 3:1. New colour pairs need the same check.

## 3. Typography

System font stack only (`--mt-font-sans`: `system-ui, -apple-system, Segoe UI, Roboto, …`). No web fonts are downloaded.

| Token           | Size          | Use                                          |
| --------------- | ------------- | -------------------------------------------- |
| `--mt-text-3xl` | 36px bold     | Summary win %                                |
| `--mt-text-2xl` | 28px bold     | Score preview (2–1)                          |
| `--mt-text-xl`  | 22px bold     | Page titles                                  |
| `--mt-text-lg`  | 18px semibold | Deck name, result buttons, Save              |
| `--mt-text-md`  | 16px          | Body and **every input** (prevents iOS zoom) |
| `--mt-text-sm`  | 14px          | Labels, help, table cells                    |
| `--mt-text-xs`  | 12px semibold | Badges, table headers, tab labels            |

Scores, stats, records and tables use `font-variant-numeric: tabular-nums`. Use an en dash for records and scores (`6–3–1`, `2–1`).

## 4. Space, size, shape, motion

- Spacing: 4px base, `--mt-space-1` (4) to `--mt-space-12` (48). Page gutters 16px on mobile, 24px on desktop. Logger fields are 20px apart.
- Touch targets: **≥ 44 × 44px** for everything interactive (`--mt-touch-min`). Inputs and standard buttons 48px, Save 56px, result buttons 64px.
- Radius: 6 (small), 10 (controls), 14 (cards, sheets), pill (badges).
- Borders: 1px; 2px for result controls, invalid fields and empty pickers.
- Motion: 120ms / 200ms with one easing curve. Durations become 0 under `prefers-reduced-motion`. Nothing animates except press feedback, sheets and spinners.

## 5. Layout

|                 | Mobile (< 960px)                             | Desktop (≥ 960px)                                                                            |
| --------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Navigation      | Bottom tab bar: Log, Results, Decks, More    | 232px left sidebar: Log, Results, Decks; Team group with Members and Archetypes (admin only) |
| Logger          | Single column, full width minus 16px gutters | Same column, max 560px, centred in the content area                                          |
| Results, tables | Single column; tables scroll horizontally    | Up to 1120px; summary cards side by side                                                     |
| Pickers         | Bottom sheet (max 80% height)                | Popover under the trigger, same width                                                        |

The logger is the landing page on both (FRONTEND_ARCHITECTURE §3). The tab bar pads for `env(safe-area-inset-bottom)`. “More” holds Team, Archetypes (admins) and Sign out.

## 6. Components

Class names in the mockup (`mt-*`) describe the specification. The frontend may name Vue components as it likes but must match the look, states and behaviour.

### Buttons

Primary (accent fill, one per screen), secondary (outlined), tertiary (text, accent colour), danger (outlined red, always behind a confirm step), icon button (44px square, required `aria-label`). Disabled uses `surface-sunken` and `text-subtle`.

### Wordmark

The product name leads every pre-access page (/login, /join, /access-required, /privacy): a 36px mark (a tally of four strokes and a strike, `on-accent` on an `accent` tile, inline SVG, `aria-hidden`) and “MagicTracking” at `--mt-text-2xl` bold. On /login it is the page's `<h1>` and there is no separate “Sign in” title; elsewhere it is a `<p>` and the page's own `<h1>` (`--mt-text-xl`) follows. Not a link, not focusable. Forced colours: CanvasText tile, Canvas strokes. In-app pages do not use it. Spec: mockup 329 (#331).

### Sign-in provider buttons

Full-width buttons, Google then Discord (the account's provider first after a provider conflict), labelled “Continue with Google” / “Continue with Discord”, with the provider's official logo at 20px, `alt=""`, 12px before it and 10px after.

- **Google** uses Google's own button themes, not our tokens: light `#FFFFFF` / stroke `#747775` / text `#1F1F1F`, dark `#131314` / `#8E918F` / `#E3E3E3`, following the colour scheme. The label uses our system font (owner decision, #331). Never put the G on the accent fill.
- **Discord** is a secondary button with Discord's black symbol in light mode and white symbol in dark mode.
- Logos come from `design/assets/` unchanged: never recoloured, cropped or redrawn.
- The Google G is `google-g.png`, a 60×60 (3×) raster of Google's official gradient G, shown at 20×20. The vector export draws its gradient with `<foreignObject>`, which Safari renders unreliably inside `<img>`, so we ship the raster alone: one asset, the same look in every browser, no fallback. Never swap it back to an SVG that uses `<foreignObject>`. Spec: #333.
- Pending: a spinner replaces the pressed button's logo (“Opening Google…”); the other button is disabled with its logo at 50%.

### Deck picker

A 60px button showing the deck name (one line, ellipsis), a format badge and the deck's archetype, with “Change”. States: remembered, long name, remembered deck archived (“Choose a deck”, dashed), validation error, open list, no active decks (link to create one).

- Lists only the player's own active decks, most recently used first; search appears above 6 decks.
- Never auto-select a replacement for an archived or missing remembered deck.
- Changing to a deck in another format clears the opponent and keeps results and note.

### Opponent archetype picker

ARIA combobox. Nothing preselected. On focus it lists every archetype in the deck's format, most logged by the team first; typing filters by substring, case-insensitive, with the match underlined.

- “Create “…”” is the last row, shown only when the text is not an exact match, with “Adds it to {format} for the whole team”. Pending and failed states are in the mockup. A server exact-name conflict selects the existing archetype.
- **Unknown is a separate tertiary button under the field** (“Don't know? Mark as Unknown”), never a list row.
- Selected value shows as an accent-soft chip with a 44px clear button. Unknown shows as a dashed neutral chip.
- Keyboard: ↑/↓ move, Enter selects, Esc closes and returns focus.

### Result entry

A segmented control switches **Games** (default) and **Match only**.

- **Games:** three result buttons append the next game to an ordered chip row (G1, G2, …) with a live score. “Undo game N” removes the last game. The buttons are disabled once either side has 2 game wins. Draws never end the sequence. Any score with unequal wins (including 1–0) is a valid result.
- **Tied sequence:** a warning panel, “Game wins are tied N–N”, with a checkbox, “Yes, the match ended in a draw”. Save is refused until it is ticked or another game is added.
- **Match only:** the same three buttons act as a radio group; the selected one is filled with a corner dot.
- Switching mode keeps the other mode's entry until save; only the active mode is saved.

**Win / Loss / Draw never rely on colour.** Each has its letter or word, an icon (✓, ✕, =), and Draw uses a dashed border. Game chips repeat the letter and icon.

### Note

Collapsed tertiary disclosure, “+ Add note (optional)”, with `aria-expanded`. Expanded: a 16px textarea and help text, “Teammates can read notes. Only you can edit them. Don't include opponents' names or personal details.” When collapsed with text, it shows a one-line preview.

### Match details (platform, play context, play or draw)

A collapsed disclosure, “+ Add details (optional)”, between the teammate opponent and the note. Open, it is one card with three segmented radio groups. Each starts on **Not set**, which records nothing and is the visible way back. Two rows of two for platform and play context, one row of three for play or draw. Collapsed with values, it is a selection chip that lists them, opens the section, and has a 44px “Clear details” button. Values carried over from the last match say “Same as your last match”. Read-only screens show only what is set, never a guess. Spec: mockup 545 (#545).

### Save and feedback

- Save is never disabled for missing fields. Pressing it shows an error summary above it, marks each field, and moves focus to the first invalid field.
- Pending: “Saving…” with a spinner, `aria-busy`, presses ignored, the fields wrapper made `inert` (no focus or input) and dimmed to 60%. Save and the status message stay at full contrast.
- Success: a success alert at the top of the logger (`role="status"`): “Saved: Win 2–1 vs Izzet Phoenix”, the deck and format, and a View match link. Deck kept; opponent, results and note cleared; focus to the opponent field. The alert stays until the player starts the next entry; it never disappears on a timer.
- Failure: a danger alert (`role="alert"`), “Couldn't save the match. Your entry is still here…”, and the button reads “Try again”.

### Alerts

Success, danger, warning, info: soft background, 4px left border in the solid colour, icon, title and body. Info is for something that just happened, and for no-permission and read-only notices (lock icon). It is never used for guidance or empty states: those are hints.

### Hints and empty states

Guidance that is always true for the screen is plain text: a semibold 16px title, then help text, then at most one text link. No box, icon or coloured edge. A hint without a title is one help paragraph. The title is a paragraph, not a heading, and a hint is not a live region. Spec: mockup 547 (#547).

While a member has no active decks, Decks shows one “New deck” button, full width under the hint, and none in the page header.

### Divided list

Members, former members and invite links on Team: one card with a divider between rows. Rows are not links, so there is no hover state; actions stay in the row. Items that are buttons, such as decks, keep separate cards. Spec: mockup 547 (#547).

### Summary stat

Label, win % (36px, one decimal), “95% CI low% – high%”, a decorative interval bar (0–100% track with a 50% tick, `aria-hidden`), and the record: W–L–D, total, decisive. The help line reads “Win % = wins ÷ (wins + losses). Draws are not counted.” A “How to read this” link opens the reporting help.

- No decisive matches: “No win % yet”, with no percentage, interval or bar, and the record still shown.
- Team view counts **reports**, not matches, and always shows the mirrored-teammate-entry note.
- Intervals appear only on player and team summaries.

### Data table

A caption with a filter summary, a sunken header row, text left-aligned and numbers right-aligned. The first column wraps; the others do not. The wrapper scrolls horizontally on narrow screens. Sortable headers are buttons with `aria-sort`. No decisive matches shows “—”, announced as “No decisive matches”. Empty and load-failed states are in the mockup.

### Navigation

The active item uses accent text, `aria-current="page"`, and an indicator bar (a top bar on tabs, a left bar plus accent-soft fill in the sidebar). Icons always have visible labels.

### Loading

Small centred spinner with text for app bootstrap (“Loading your team…”). Skeleton blocks in `surface-sunken` for content areas. No shimmer animation.

## 7. Accessibility rules

**Target: WCAG 2.2 level AA**, checked on every mockup before its PR, not only on this one. These rules are requirements for screens, not suggestions.

### Perceivable

- Contrast: text ≥ 4.5:1, large text (≥ 24px, or ≥ 18.5px bold) ≥ 3:1, and control boundaries, focus rings and meaningful icons ≥ 3:1, in **both** themes (section 2). Never lower contrast with `opacity` on text; use a token instead.
- Never use colour as the only signal. Results carry a letter or word and an icon, and Draw uses a dashed border. Selection adds a fill change and a marker. Errors add an icon and text.
- **Forced colours** (Windows High Contrast): selected, current and disabled states use system colours (`Highlight`, `HighlightText`, `GrayText`, `CanvasText`) under `@media (forced-colors: active)`, because author backgrounds are removed there.
- `prefers-contrast: more` makes decorative borders control-strength and subtle text muted (`tokens.css`).
- Text sizes are in `rem`, so they follow the browser font size. Layouts reflow with no horizontal page scroll at 320 CSS px (equivalent to 400% zoom); only data tables may scroll sideways, inside their own wrapper.
- Visible text is a real label: placeholders are hints, never the only label. Abbreviations are expanded for assistive tech (`<abbr title="95% confidence interval">95% CI</abbr>`).
- Decorative SVGs and visuals (the CI bar, empty game slots) are `aria-hidden`; the numbers next to them are the accessible content.

### Operable

- Everything works by keyboard alone, in visual order, with no keyboard traps outside open dialogs.
- Visible focus on every interactive element: 3px `--mt-color-focus` outline, 2px offset, `:focus-visible`. Focus is never hidden behind the fixed tab bar (`scroll-padding-bottom`, WCAG 2.4.11).
- A “Skip to content” link is the first focusable element on every page, targeting `<main id="main" tabindex="-1">`.
- Targets are ≥ 44 × 44px, including links inside alerts and sortable table headers. This is stricter than the 24px WCAG 2.2 minimum.
- No time limits: status and success messages never disappear on a timer, and sessions don't expire mid-entry without warning.
- Motion: only press feedback, sheets and spinners animate, and durations become 0 under `prefers-reduced-motion`. Nothing flashes.

### Understandable

- One `<h1>` per page (its title), then `h2`/`h3` in order. `<html lang="en">`, and the document `<title>` names the page (“Log a match · MagicTracking”).
- Every field has a visible label, associated in code (`<label for>`, or `role="group"` with `aria-labelledby` for button groups).
- Errors: on Save, an error summary (`role="alert"`) lists what is missing, each field gets `aria-invalid="true"` and `aria-describedby` pointing to its message, and focus moves to the first invalid field. Messages say how to fix the problem.
- Destructive actions (delete match, remove member, revoke invite) need confirmation, and the dialog names what will be lost.
- Consistent navigation: the same destinations, in the same order, with the same names on every page.

### Robust: component patterns

Use native elements first (`button`, `a`, `input`, `table`, `dialog`). When ARIA is needed, follow the WAI-ARIA Authoring Practices pattern exactly:

| Component                     | Pattern                                                                            | Required details                                                                                                                                                                 |
| ----------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deck picker                   | Button opening a modal dialog (sheet) or popover                                   | `aria-haspopup="dialog"`, focus moves into the sheet, Esc closes, focus returns to the button; its name includes all its visible text (WCAG 2.5.3)                               |
| Archetype picker              | Combobox with listbox popup                                                        | `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant` on the input; every listbox has a name; options have ids; ↑/↓/Enter/Esc |
| Unknown, Undo, Add note       | Buttons                                                                            | Note disclosure has `aria-expanded` and `aria-controls`                                                                                                                          |
| Entry mode, match-only result | Radio group                                                                        | `role="radiogroup"` with a name; one tab stop; arrow keys move and select                                                                                                        |
| Game result buttons           | Buttons in a named group                                                           | Group name gives context (“Add game 3 result”); disabled with the native `disabled` attribute                                                                                    |
| Game chips                    | Ordered list                                                                       | Each chip's accessible text is “Game 1: Win”; the visible “G1 W” is `aria-hidden`                                                                                                |
| Score and game changes        | Polite live region                                                                 | “Game 2: Loss. Score 1–1.” and “Match over: Win 2–1.”                                                                                                                            |
| Save feedback                 | `role="status"` for success, `role="alert"` for failure and the validation summary | Pending Save sets `aria-busy="true"` and `aria-disabled="true"` (it stays focusable)                                                                                             |
| Data table                    | Native `table`                                                                     | `caption`, `th scope`, sortable headers are buttons inside `th` with `aria-sort`, and “—” cells have hidden text “No decisive matches”                                           |
| Navigation                    | `nav` landmark with a name                                                         | `aria-current="page"` on the current item; icons always paired with visible text                                                                                                 |

### How each mockup is checked

1. axe-core (`wcag2a`, `wcag2aa`, `wcag21aa`, `wcag22aa`, `best-practice`): **0 violations** at 390px, 1280px and 320px, in light and dark.
2. A script finds every visible interactive element smaller than 44 × 44px; there must be none.
3. Keyboard pass: tab through the whole page and confirm order, visible focus and no traps.
4. Contrast ratios for any new colour pair are computed and recorded in section 2.
5. The PR body states the results of 1–4.

QA repeats steps 1–3 on the built screen. Developers should also smoke-test the logger with VoiceOver (iOS) or TalkBack (Android) before P0 acceptance.

## 8. Copy

- Plain, short and second person: “Choose the deck you played.” Sentence case everywhere.
- Errors say what to do next. Failures say what was kept (“Your entry is still here”).
- Use “Unknown archetype”, “match only”, “decisive matches”, and “reports” (team totals) consistently.
- Failure messages put what was kept first, then the next step: “Your entry is still here. Check your connection and try again.” Blame the connection only when the request never reached the server; otherwise say “Try again. If it keeps failing, reload the page.”
- Never show a raw error code, an HTTP status or a validator’s own message. Unknown, rate-limit and server errors use the fixed client text in the table below.
- Empty states say what goes here and how to fill it: “No teammate decks yet. They appear here once teammates add decks.”

### Words we use

| Use                        | Means                                                    | Don’t use                                   |
| -------------------------- | -------------------------------------------------------- | ------------------------------------------- |
| match                      | One logged match against one opponent                    | result, entry, record (for the match)       |
| game                       | One game inside a match                                  | round                                       |
| Win, Loss, Draw            | The result of a game or a match                          | W/L/D on its own, outside the record column |
| match only                 | Logging just the match result, without games             | match result mode                           |
| log a match, Log (the tab) | Saving a new match                                       | the logger, record a match                  |
| deck                       | A deck you saved: name, format, archetype                | list, decklist                              |
| archetype                  | The shared deck type, per format                         | deck type                                   |
| Unknown archetype          | The opponent’s archetype wasn’t known                    | Unknown (alone), Unknown opponent           |
| decisive matches           | Wins plus losses; draws left out                         | Decisive (alone), games played              |
| details                    | Platform, play context, and play or draw on a match      | metadata, extra info                        |
| play context               | Why you played: Testing, League or ladder, Tournament    | event type, category                        |
| On the play, On the draw   | Who started game 1; “play or draw” names the choice      | went first, OTP, OTD                        |
| Not set                    | A detail nobody recorded                                 | Unspecified, None, N/A                      |
| season                     | A named date range for one format                        | period, event, set                          |
| All seasons                | Results with no season selected                          | All time, No season                         |
| reports                    | Team totals: each member’s report of a match             | matches (in team totals), mirrored reports  |
| team                       | The group that shares results                            | group, club                                 |
| member                     | Anyone on the team                                       | user, player (outside results)              |
| teammate                   | Another member, from your side                           | other members                               |
| teammate opponent          | The member you played, when you mark it on a match       | internal match, teammate match              |
| games between teammates    | Team results switch for matches with a teammate opponent | internal games, mirrored reports            |
| player                     | A row or filter in results only                          | member (in results tables)                  |
| admin, team sharer, member | The three roles                                          | owner (for a role)                          |
| invite link                | The link that lets someone join                          | invitation, invite (as a noun)              |
| your changes / your entry  | What was kept after a failed save (edit / new item)      | your edits                                  |
| Sign in, Sign out          | Starting and ending a session                            | Log in, Log out, Login                      |

### Fixed error text

| When                                     | Text                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| No response (offline, network)           | Check your connection and try again.                                                       |
| Too many requests (`rate_limited`)       | You’re going a bit fast. Wait a minute, then try again.                                    |
| Server error, unavailable, unknown code  | Something went wrong on our side. Try again in a moment.                                   |
| Field check failed with no known message | Check this field and try again.                                                            |
| Not found (deck or match)                | We can’t find that deck. It may have been deleted. (“match” for matches)                   |
| Not yours to change                      | You can only change your own decks. / Only the member who logged this match can change it. |
| Page not found                           | Page not found. Check the address, or go back to logging: “Log a match” link.              |

Prefix a save failure with what was kept (“Your entry is still here.”). The client shows a server message only for `forbidden`, `not_found`, `in_use`, `stale_edit` and `invalid_result`, and a field message only when it is one the client already has text for. Every other code (`rate_limited`, `unavailable`, `internal`, `idempotency_conflict`) and any raw validator text uses this table. `unauthenticated` and `access_removed` show no message in place: they send the person to the sign-in or access-required screen. `validation_failed` shows its field errors with the field rows above (a known field message, or “Check this field and try again.”).
