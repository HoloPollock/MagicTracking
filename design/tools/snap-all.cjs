// Capture every screen of every mockup (light + dark, 390x844 and 1280x800) into an output dir,
// with animations frozen, so before/after renders can be compared pixel for pixel.
const { chromium } = require('playwright')
const path = require('path')
const fs = require('fs')
const out = process.argv[2]
fs.mkdirSync(out, { recursive: true })
const mockups = fs
  .readdirSync('design/mockups')
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.slice(0, -5))
;(async () => {
  const b = await chromium.launch()
  let n = 0
  for (const name of mockups) {
    for (const [vp, w, h] of [
      ['m', 390, 844],
      ['d', 1280, 800],
    ]) {
      for (const theme of ['light', 'dark']) {
        const p = await b.newPage({
          viewport: { width: w, height: h },
          deviceScaleFactor: 1,
          colorScheme: theme,
        })
        await p.goto('file://' + path.resolve(`design/mockups/${name}.html`) + '?theme=' + theme, {
          waitUntil: 'networkidle',
        })
        await p.addStyleTag({
          content: '*,*::before,*::after{animation:none!important;transition:none!important}',
        })
        await p.evaluate(() => document.fonts.ready)
        await p.waitForLoadState('networkidle')
        await p.waitForTimeout(150)
        const shots = await p.$$eval('[data-shot]', (els) => els.map((e) => e.dataset.shot))
        if (!shots.length) {
          await p.screenshot({ path: `${out}/${name}-${vp}-${theme}.png`, fullPage: true })
          n++
        }
        for (const s of shots) {
          const el = await p.$(`[data-shot="${s}"] .ds-frame`)
          await el.screenshot({ path: `${out}/${name}-${s}-${vp}-${theme}.png` })
          n++
        }
        await p.close()
      }
    }
  }
  await b.close()
  console.log('captured', n)
})()
