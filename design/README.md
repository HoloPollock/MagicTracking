# Design

Owned by the Designer agent ([agents/designer.md](../agents/designer.md)). Nothing here is application code.

```text
DESIGN_SYSTEM.md   Approved design system (owner-approved; changes need the owner)
tokens.css         CSS custom properties for every token; imported by the frontend
mockups/           One self-contained HTML file per screen or flow: <issue>-<slug>.html
screenshots/       Playwright captures at 390×844 and 1280×800: <issue>-<slug>-<state>-{mobile,desktop}.png
```

A mockup is the frontend's specification for layout, copy, and states. The product rules in [PRODUCT_DESIGN.md](../PRODUCT_DESIGN.md) take precedence over a mockup. If they disagree, the mockup is wrong.
