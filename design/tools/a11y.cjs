// Accessibility audit of the design-system mockup: axe-core (WCAG 2.0–2.2 A/AA + best practices),
// target sizes, reflow at 320px, forced-colors screenshot, and keyboard tab order.
const { chromium } = require('playwright')
const path = require('path')
const fs = require('fs')
const S = process.env.AXE_DIR || path.join(require('os').tmpdir(), 'axe') // npm i --prefix "$AXE_DIR" axe-core@4.10.2
const axe = fs.readFileSync(S + '/node_modules/axe-core/axe.min.js', 'utf8')
const file = 'file://' + path.resolve(process.argv[2] || 'design/mockups/2-design-system.html')
;(async () => {
  const b = await chromium.launch()
  for (const [w, h] of [
    [390, 844],
    [1280, 800],
    [320, 640],
  ]) {
    for (const theme of ['light', 'dark']) {
      const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: theme })
      await p.goto(file + '?theme=' + theme)
      await p.addScriptTag({ content: axe })
      const r = await p.evaluate(() =>
        axe.run(document, {
          runOnly: {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
          },
        }),
      )
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      const small = await p.evaluate(() =>
        [
          ...document.querySelectorAll(
            'button, a[href], input, textarea, select, [role=option], [role=radio], [role=combobox]',
          ),
        ]
          .filter((e) => !e.closest('.ds-scaffold-exempt') && e.offsetParent !== null)
          .map((e) => [e, e.getBoundingClientRect()])
          .filter(
            ([e, r]) =>
              (r.width < 44 || r.height < 44) && !(e.type === 'checkbox' && e.closest('label')),
          )
          .map(
            ([e, r]) =>
              `${e.tagName}.${e.className} "${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`,
          ),
      )
      console.log(
        `\n== ${w}px ${theme}: ${r.violations.length} axe violations, overflow ${overflow}px`,
      )
      for (const v of r.violations)
        console.log(
          ` - [${v.impact}] ${v.id}: ${v.help} (${v.nodes.length})\n     e.g. ${v.nodes[0].target.join(' ')}`,
        )
      if (w === 390 && theme === 'light')
        console.log(
          ' small targets:',
          small.length ? '\n   ' + [...new Set(small)].join('\n   ') : 'none',
        )
      await p.close()
    }
  }
  // Forced colours (Windows High Contrast) rendering of result controls.
  const p = await b.newPage({ viewport: { width: 390, height: 844 }, forcedColors: 'active' })
  await p.goto(file + '?theme=light')
  const cards = await p.$$('.ds-card')
  if (cards[13]) await cards[13].screenshot({ path: S + '/forced-results.png' })
  // Keyboard: first 8 tab stops.
  const k = await b.newPage({ viewport: { width: 390, height: 844 } })
  await k.goto(file)
  const stops = []
  for (let i = 0; i < 8; i++) {
    await k.keyboard.press('Tab')
    stops.push(
      await k.evaluate(() =>
        (
          document.activeElement.textContent ||
          document.activeElement.getAttribute('aria-label') ||
          document.activeElement.tagName
        )
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 40),
      ),
    )
  }
  console.log('\nTab order:', stops.join(' | '))
  await b.close()
})()
