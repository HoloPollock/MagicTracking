# Design tools

Helper scripts the Designer agent uses to check mockups. Run them from the repo root, which has Playwright and its Chromium pre-installed.

| Script                                 | Use                                                                                                                                                                                                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a11y.cjs <mockup.html>`               | axe-core 4.10.2 (WCAG 2.2 AA + best practice) at 390, 1280 and 320px in light and dark. Also reports targets under 44×44, overflow at 320px and tab order. Needs axe-core installed: `npm i --prefix "$AXE_DIR" axe-core@4.10.2`. `AXE_DIR` defaults to `<tmp>/axe`. |
| `shoot.cjs <mockup.html> <out-prefix>` | One screenshot per `[data-shot]` frame at 390×844 and 1280×800, deviceScaleFactor 1. Pass an absolute prefix or a scratch folder, then copy the shots you want into `design/screenshots/`.                                                                           |
| `snap-all.cjs <out-dir>`               | Captures every mockup in both themes and at both sizes, with animations frozen, for before/after comparison.                                                                                                                                                         |
| `diff.py <dir-a> <dir-b>`              | Pixel-diffs two `snap-all` folders. A difference of 2/255 or less counts as noise.                                                                                                                                                                                   |

None of these scripts are run by the app or by CI.
