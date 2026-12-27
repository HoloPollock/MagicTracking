# Frontend Architecture

Initial proposal — November 15, 2026

Status: Vue/Vite frontend and TypeScript backend are the workspace direction. A tooling-only scaffold now exists; application features are not implemented. Detailed integration choices remain subject to the checks below. Product requirements are defined in [PRODUCT_DESIGN.md](./PRODUCT_DESIGN.md). Server responsibilities and deployment tradeoffs are detailed in [BACKEND_ARCHITECTURE.md](./BACKEND_ARCHITECTURE.md).

## 1. Recommended direction

Use **Vue 3, Vite, Vue Router, and TypeScript** as a client-rendered single-page application (SPA), deployed on Vercel. This replaces the initial Nuxt/SSR recommendation after reviewing simpler options against the actual P0 requirements. Vue's official tooling supports this setup through [create-vue and Vite](https://vuejs.org/guide/scaling-up/tooling.html).

Keep the frontend and backend as distinct modules in one repository. The frontend talks to same-origin JSON endpoints under `/api/v1`; a TypeScript Nitro backend remains the proposed server choice. Vercel documents a [Vite + Nitro integration](https://vercel.com/docs/frameworks/full-stack/vite-with-nitro) that can put static frontend assets and API functions in one deployment without adopting Nuxt. Verify the pinned integration, routing, and auth together before treating this topology as proven. There is no browser-to-database connection.

Nuxt UI with Tailwind CSS can remain a component-library candidate: it also supports [plain Vue/Vite](https://ui.nuxt.com/docs/getting-started/installation/vue), despite its name. Its component/auto-import conventions are optional complexity to assess in the logger prototype; the application architecture should not depend on that library.

Installed development/frontend package versions are pinned in the root package manifest and Bun lockfile. The workspace uses NVM-managed Node 24, with Bun for installation and package scripts. Backend runtime packaging remains deferred: the currently documented Nitro Vite plugin resolves to a release-candidate package. See the [workspace README](./README.md) for the recorded package versions and first-integration checkpoint.

### Vue/Vite SPA versus Nuxt SSR: P0 through P1

**Assessment:** Vue/Vite is a viable foundation for the agreed P0.5/P1 roadmap, not a prototype that inherently needs replacing as features grow. None of the planned features below requires server-rendered Vue pages. The main long-term risk is inconsistent application structure and data/state handling, which must be addressed in either framework.

These are design judgments based on the product requirements and official documentation, not measured performance or capacity guarantees. Future requirements outside the current roadmap may change the recommendation.

| Dimension | Vue/Vite SPA | Nuxt with SSR |
| --- | --- | --- |
| P0 development | Explicit browser components, router, and API calls; we assemble consistent fetching/error/guard patterns | More built-in conventions for routes, fetching, server endpoints, and app structure; we also handle server/client execution |
| First visit | Downloads JavaScript and fetches authenticated bootstrap before showing private data | Can include authenticated data in initial HTML; interactive controls still require client startup/hydration |
| Adding screens and features | Add routes, feature modules, and query functions; shared behavior needs deliberate conventions | Similar Vue feature work, with framework conventions reducing repeated assembly |
| Complex interaction | Vue handles drafts, filters, revision comparison, and charts in the browser | The same Vue capabilities after hydration; SSR does not remove client state complexity |
| Deployment and traffic | Static UI assets plus API functions; no per-request Vue page-rendering work | Adds page-rendering work for dynamic SSR routes; private data still needs careful cache isolation |
| API/database growth | Depends on backend queries, pagination, transactions, and database capacity | Depends on the same backend factors; SSR does not solve expensive reports or long imports |
| Public discoverable pages | Search/social-preview needs may call for a separate rendering solution | Better fit for dynamic HTML, metadata, and public content alongside the app |
| Main maintenance risk | Accumulating custom fetching/cache/state plumbing without a shared pattern | Framework conventions and upgrades plus browser/server, hydration, and request-state rules |

Nuxt's SSR sends initial HTML and then hydrates into an interactive Vue application; it also supports client-only and hybrid routes. Framework choice and rendering mode are separate decisions. See [Nuxt rendering modes](https://nuxt.com/docs/4.x/guide/concepts/rendering). Its [data-fetching composables](https://nuxt.com/docs/4.x/getting-started/data-fetching) coordinate server data with hydration; they do not remove the need to design mutation invalidation and permission boundaries. Vue's own [SSR guide](https://vuejs.org/guide/scaling-up/ssr.html) describes initial-content benefits and the extra lifecycle, deployment, and server-load considerations.

The present app is private and has no search-indexing requirement. SSR could still improve the first useful render on slow devices/networks, but that needs measurement; it does not automatically make the logger ready to accept input earlier.

### Fit against the actual roadmap

| Planned feature | Work in the Vue/Vite SPA | Would Nuxt SSR materially change that work? |
| --- | --- | --- |
| Seasons and platform/context/play-draw | Add filters/optional controls and API contracts; include season/context in report keys | No fundamental difference; date boundaries and grouping stay server responsibilities |
| Deck revisions and comparisons | Revision routes, version selectors, reusable deck controls, and a lazy-loaded comparison view | Similar Vue UI; historical snapshots/revision references still require backend design |
| Moxfield links/imports | Submit a server-side import request and display its result/progress; polling can be added if a future import becomes asynchronous | SSR does not avoid external-service integration, limits, or a possible future job mechanism |
| Linking/reconciling teammate reports | Add review/confirmation UI and refresh affected results | Identity, permissions, and atomic reconciliation remain backend concerns |
| Richer analytics and game breakdowns | Server aggregation/pagination, filters, and route-local chart modules; keep large datasets out of the logger | Initial report HTML may appear sooner, but queries and interactive chart costs remain |
| Multiple independent teams (planned: [docs/teams/MULTI_TEAM.md](./docs/teams/MULTI_TEAM.md) §8) | `/t/:teamId/…` routes, team-scoped API URLs, and clearing/refetching scoped state on team switch | Equivalent context and permission work; Nuxt request state must also be scoped correctly |

No listed feature implies a frontend framework rewrite. They still represent real feature/schema work; using a SPA does not implement them automatically. The existing API boundary allows the TypeScript backend to evolve independently of frontend rendering.

### P0 boundaries that prevent P1 friction

- **Organize by feature.** Group logger, results, decks, and team behavior into small modules. Route pages compose components and feature operations; they do not own database-shaped objects or duplicate business rules.
- **Split routes from the start.** Lazy-load results, administration, and later revision/chart code so new features do not all become part of the logger's startup bundle. Vue Router supports [route-level dynamic imports](https://router.vuejs.org/guide/advanced/lazy-loading.html).
- **Separate drafts, navigation, and server data.** Drafts stay local to their workflow, shareable filters stay in the URL, and fetched entities/results have one query owner. Shared client state changes through named actions. Introduce Pinia if cross-feature client state grows; Vue documents it as the scalable [state-management option](https://vuejs.org/guide/scaling-up/state-management.html).
- **Centralize data access early.** Use feature query/mutation composables over the typed API wrapper. Specify cancellation, stale responses, errors, and invalidation once. If coordinating several views becomes repetitive, adopt an established Vue query library at that boundary rather than grow a custom query-cache framework. A framework migration is not needed to add it.
- **Scope all private query keys.** Include the user/team context and relevant normalized filters. This matters even in P0; adding team switching must not expose cached data from the previous team.
- **Keep domain/contracts independent.** Pure result rules and public API schemas have no Vue, router, Nitro, or database imports. UI components call feature operations; external imports and permission checks stay on the server.
- **Keep browser side effects explicit.** Put local storage, navigation, and browser-only libraries behind lifecycle calls/adapters. This improves testing and reduces avoidable rework if SSR later becomes useful, without building SSR now.

### When to revisit Nuxt

Prefer Nuxt if repeated route/auth/data-loading assembly becomes a demonstrated maintenance burden that its conventions would reduce, or if dynamic public pages/metadata become a substantial part of the product. Also reconsider SSR if measured first-visit performance remains unacceptable after normal bundle/bootstrap improvements and server rendering shows a material improvement in a representative prototype. Nuxt can keep interactive private routes client-rendered while server-rendering other routes.

More private screens, more users, complex charts, or a P1 milestone alone are not triggers for SSR. Traffic growth should first be assessed through assets, API/database timing, payload sizes, and query plans. Nuxt's conventional project structure may help a larger development team, but Vue/Vite can also support documented feature boundaries and established state/query libraries.

If a move to Nuxt becomes justified, the intended reusable parts are Vue presentation components, pure domain functions, public API contracts, and the database/API service layer. Work still includes route registration, guards, request/session forwarding, fetching adapters, request-scoped stores, browser-only code, build configuration, and regression testing. It is an achievable migration, not a promised zero-cost switch. A public site could also be introduced alongside the private app without migrating every private screen.

**Decision to carry forward:** retain Vue/Vite SPA as the proposed P0–P1 foundation, with the boundaries above. Keep Nuxt as a credible alternative if concrete integration or future rendering needs justify its conventions. Vercel supports [Vite deployments](https://vercel.com/docs/frameworks/frontend/vite); API routes must precede the SPA fallback, and [deep links need hosting configuration](https://router.vuejs.org/guide/essentials/history-mode.html). Validate those mechanics before implementation grows.

## 2. System boundary

```mermaid
flowchart LR
    Browser[Mobile or desktop browser]
    subgraph Vercel[One Vercel project]
        Pages[Static Vue SPA assets built by Vite]
        API[Nitro API and authentication routes]
    end
    DB[(Neon Postgres)]
    OAuth[Google and Discord]
    Browser --> Pages
    Browser -->|Same-origin HTTPS and session cookie| API
    API --> DB
    API --> OAuth
```

The browser owns interaction state, immediate validation feedback, and rendering. The server owns permissions, canonical match outcomes, logged-at timestamps, persistence, and statistical calculations. Shared types reduce duplication; they do not replace server-side validation.

The modules share a deployment in this proposal. Creating separate frontend and backend design documents does not require operating separate services.

## 3. Pages and navigation

| Route | Purpose |
| --- | --- |
| `/` | Match logger; default authenticated landing page |
| `/login` | Google and Discord sign-in choices |
| `/join#<token>` | Invitation landing and sign-in handoff; the token is in the URL fragment, which browsers never send to the server |
| `/access-required` | Signed-in user without active team membership |
| `/results` | Personal/team summaries, comparisons, matchup results, recent matches |
| `/matches/[id]` | Read a match; edit/delete controls for its owner |
| `/decks` | Own and team decks; management controls for owned decks |
| `/team` | Team roster and invitation tools, according to role |
| `/admin/archetypes` | Admin rename and merge tools |

On mobile, keep Log, Results, and Decks directly reachable; team tools can live in an account/menu destination. On desktop, the same destinations can use a wider navigation layout. The logger remains the landing page on both.

Client route guards provide navigation feedback. Every protected server endpoint independently checks authentication and membership. Hiding a button is not an authorization mechanism.

## 4. Rendering and fetching

Serve a public HTML/JavaScript application shell and render pages in the browser. On startup, fetch the authenticated bootstrap from `/api/v1/bootstrap`, showing a small loading state while identity and membership are resolved. Do not embed private user data in the static shell. There is no SSR hydration payload or server-executed Vue component code in the proposed P0 frontend.

The bootstrap includes the viewer, active membership and capabilities, formats, owned active decks, remembered deck, and the opponent catalog for its format. Load other format catalogs when needed and retain them in memory during the visit. A deck switch to a loaded format needs no extra fetch.

Use the browser's fetch API through a small typed wrapper for JSON, error translation, and cancellation. Use Vue refs/computed values and composables for loading/data/error state. Deduplicate bootstrap initialization, cancel or ignore superseded filter requests, and explicitly invalidate affected data after writes. Add a query cache or global state library only if the actual complexity justifies it.

The static app shell and fingerprinted JavaScript/CSS assets contain no private data and can use public caching with appropriate freshness. Authenticated JSON and auth responses use private, non-shared caching rules. A publicly downloadable UI bundle grants no access to team data; every API request still needs server authorization.

Clear client data on sign-out, membership changes, and account changes; do not reuse another user's bootstrap or report cache. Keep backend request identity scoped to the request even though it no longer renders Vue pages.

## 5. Logger components and state

Compose the logger from a deck picker, opponent archetype picker with inline creation, ordered game editor, match-only toggle, collapsed note section, and save/status area.

The local draft contains:

- Selected deck ID.
- Opponent choice: unselected, known archetype ID, or explicitly Unknown.
- Entry mode: games or match only.
- Ordered game results, or an explicit match-only outcome.
- Draw confirmation when a game sequence is tied.
- Optional note.
- A stable submission ID and current save state.

Keep the draft in a page-scoped composable. It contains no server credentials or permissions. Use a pure shared result function to preview the outcome and stop adding games when either side reaches two wins. The backend repeats validation and determines the saved outcome.

Selecting a different deck updates the format automatically. If that changes the format, clear the opponent selection; never silently attach an archetype from another format. Retain the result and note unless the player explicitly clears them. These are proposed interaction defaults to validate in the logger prototype.

Typing in the archetype picker filters existing options and offers inline creation. Unknown remains an explicit secondary action. Exact-name conflicts during inline creation should resolve to the existing archetype instead of forcing the player to restart.

### Remembering the deck

Store the selected deck as a per-member server preference. Keep a browser-local copy keyed by user/team for immediate reuse, then reconcile against current owned active decks. Preference updates run separately from match saving and must not block it.

If the remembered deck is archived or unavailable, ask for a deck selection. Do not automatically choose another deck, which could lead to incorrect logging.

### Save behavior

1. Validate required selections and show field-level feedback.
2. Require explicit match-draw confirmation for a tied sequence.
3. Send the draft with a submission ID used as an idempotency key.
4. Prevent duplicate button presses while the request is pending.
5. After server confirmation, retain the deck and clear opponent, results, draw confirmation, and note. Generate a new submission ID.
6. On failure, retain the draft. A retry of the same payload uses the same submission ID; an edited payload gets a new one.

Do not display a successful save before the server confirms persistence. A timeout can mean the server committed the match but the response was lost; idempotent retry prevents a duplicate record.

If a player edits the draft while a save is pending, either hold editing until the result returns or preserve edits made after the submitted version. The initial implementation should use the simpler, brief pending-state lock to avoid clearing a newer draft accidentally.

P0 does not promise offline logging or a persistent queue. Preserve unsaved data during ordinary in-app navigation and show an unsaved-change prompt when leaving a nonempty draft. Device-restart recovery is a separate enhancement.

## 6. Results and editing

Use a shared results page with Personal and Team modes. Keep report filters in URL query parameters so refresh/back navigation preserve the current view. The backend validates every filter, including whether referenced records belong to the current team.

Render server-computed summary counts, win percentage, and player/team Wilson interval bounds. Use tables for deck and matchup comparisons initially. Both the summary and table requests use the same normalized filter object; a response to an older filter selection must not overwrite the current selection.

Keep the W–L–D record, total reports, and decisive-match denominator understandable. Confidence intervals appear on player/team summaries only. With no decisive matches, show a placeholder instead of a percentage or interval. Include a short explanation of team totals and mirrored teammate entries.

After a match is created, edited, or deleted, invalidate affected recent-match and results data. After an archetype merge, refresh catalogs, deck labels, and reports. P0 can refresh when returning to a view rather than introduce realtime subscriptions.

Match edit forms use the same result controls as the logger, prefilled from the saved record. Send the record version with edits; show a reload/review prompt on a concurrent-edit conflict rather than overwriting another tab's changes.

## 7. Authentication and invitation experience

Use Better Auth's Vue client with the backend's Google/Discord configuration. The auth handler belongs to the backend, which has a documented [Nitro integration](https://better-auth.com/docs/integrations/nitro); a Nuxt page/rendering layer is not required for that boundary.

Keep session credentials in secure HTTP-only cookies. The frontend reads a sanitized viewer/capability response rather than storing access tokens in browser storage. A player with no membership sees the access-required flow even if OAuth sign-in succeeded.

When joining, preserve the pending invitation through OAuth using server-managed short-lived state. After sign-in, the server revalidates the invite and grants member access. The invite link carries the raw token in the URL fragment (`/join#<token>`), so it never reaches a request line, a `Referer`, or server logs; the page reads it, sends it only in a POST body, and removes it from the visible URL. Keep invite values out of analytics and application logs.

Explain that a player uses one provider in P0. Show a helpful error when a different-provider sign-in conflicts with an existing account; do not silently link accounts by email.

If access is removed, clear private client data on the next authorization failure and show access-required. Reauthentication alone does not restore membership.

## 8. Proposed source organization

Use **one repository for the entire product**, initially with one root package manifest, one dependency lockfile, and the proposed single Vercel deployment. Keep frontend, API handlers, backend services, shared contracts, migrations, and tests in that repository. Separate modules through imports and directories; independent published packages, workspaces, and a monorepo task runner are unnecessary for P0.

```text
src/
  main.ts                # Browser entry point
  App.vue                # Shared app shell and router outlet
  router/                # Explicit routes and navigation guards
  pages/                 # Logger, results, decks, membership/admin pages
  components/
    logger/
    results/
    decks/
    team/
  composables/           # Draft, API access, catalogs, results filters
  lib/                   # Typed fetch wrapper and auth client
  assets/                # CSS and static design assets
shared/
  contracts/             # Request/response validation schemas and public types
  domain/                # Pure match-result rules; no DB or framework imports
server/api/              # Nitro route adapters; backend document owns details
server/                  # Backend services, auth configuration, DB, policies
db/
  migrations/            # Versioned SQL alongside the application changes
tests/
  unit/
  integration/
  e2e/
```

Database schema types and auth secrets stay out of `shared/`. API contracts are deliberate public shapes, not direct exports of database rows.

Keep the Vue app, TypeScript API, shared contracts, and migrations in this same repository. Add workspace packages or independent builds only when there is an actual second app, reuse boundary, or release need.

### Styling

The global layer is three stylesheets, imported once in `src/main.ts` in this order: `design/tokens.css` (every colour, space, type, and motion value, light and dark), `src/assets/base.css` (the base reset and page defaults), and `design/components.css` (design-owned `mt-*` primitives such as buttons, alerts, inputs, and spinners). `src/assets/auth-layout.css` holds the sign-in layout's outer rules, because `index.html` shows that layout before any Vue component runs.

Everything else goes in `<style scoped>` inside the Vue component that owns it, and takes colour, space, and type from the tokens (layout widths, breakpoints, and forced-colors system colours may be literals). A style starts scoped. It moves to the global layer only once a second, unrelated component needs it, under the `mt-` prefix and through a design PR to `design/components.css`. Changes to `design/components.css` are design PRs, and QA checks both the mockups and the app against them. Bare-element selectors appear only in the base reset, or scoped under a component class (including `:slotted()` content).

## 9. Validation plan

Use Vitest for meaningful pure-rule and component behavior, and Playwright for a small set of end-to-end flows. Test the actual mobile logger, keyboard-only use, save failure/retry without duplication, draw confirmation, remembered decks, expired invites, and owner-only editing. Verify account-to-account cache isolation and private API responses. Test direct navigation/refresh on nested routes, API-route precedence over the app-shell fallback, and startup/auth loading behavior on mobile connections.

Measure routine logging with teammates and observe the number of selections and network waits. The under-15-second target remains a hypothesis. Optimize initial bootstrap size and lazy-load the results/admin interface rather than add speculative infrastructure.

As P1 modules are introduced, verify they remain outside the logger's initial route bundle, filter/query keys include new context, and mutations refresh every affected report. Before enabling multi-team navigation, explicitly test team-switch cache isolation and corresponding backend permissions. Compare SSR only against representative measured startup behavior, not framework marketing or total feature count.

These are planned checks for implementation. The current scaffold configures linting, formatting, strict type checking, and a test runner. Application features and test cases have not been created; see the README for the checks available now.

## 10. Alternatives and next discussion

| Option | Effect on this frontend | Assessment |
| --- | --- | --- |
| Vue/Vite + TypeScript Nitro API | Explicit Vue app with shared TypeScript contracts; verify the documented Vite/Nitro deployment integration | Revised starting proposal |
| Nuxt SPA + TypeScript Nitro API | Integrated framework conventions replace some manual assembly while retaining client rendering | Fallback if it demonstrably reduces setup/maintenance work |
| Nuxt SSR or hybrid + TypeScript API | Vue remains, with rendering and request-state conventions described above | Reconsider for measured initial-load, substantial public rendering, or convention/maintenance needs |

The frontend direction is Vue/Vite for both P0 and the planned P1 roadmap, in one repository with a TypeScript backend. Verify the chosen one-origin auth/API/deep-link packaging during the first implementation slice. The roadmap comparison and revisit criteria above govern any later Nuxt decision. Component layout and interaction details should be refined with a logger prototype when application implementation starts.
