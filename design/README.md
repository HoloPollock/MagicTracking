# Design

Owned by the Designer agent ([agents/designer.md](../agents/designer.md)). Nothing here is application code.

```text
DESIGN_SYSTEM.md   Approved design system (owner-approved; changes need the owner)
tokens.css         CSS custom properties for every token; imported by the frontend
components.css     Shared global primitives (mt-* buttons, alerts, inputs, …); imported by the frontend and every mockup
mockups/           One HTML file per screen or flow (<issue>-<slug>.html); links ../tokens.css and ../components.css only
screenshots/       Playwright captures at 390×844 and 1280×800: <issue>-<slug>-<state>-{mobile,desktop}.png
```

A mockup is the frontend's specification for layout, copy, and states. The product rules in [PRODUCT_DESIGN.md](../PRODUCT_DESIGN.md) take precedence over a mockup. If they disagree, the mockup is wrong.

## Shared components (`components.css`)

`components.css` holds the global primitives only: button (all variants), icon and icon button, focus ring, skip link, sr-only, spinner, alerts, hints, help, error, label, page title, badge, input, textarea, segmented control, skeleton, the wordmark and the sign-in provider button. Its rules are the approved design-system rules, copied exactly; it has no reset and no page or feature layout (logger, decks, results, sheets, tables and navigation stay in each mockup and in scoped Vue components).

- Both the app and every mockup import it after `tokens.css`. Mockups must not carry their own copy of these rules.
- **Any change to `components.css` is a design PR.** QA checks the mockups and the app against it.
- A new primitive, or a visual change to an existing one, needs owner approval like any other design-system change.
