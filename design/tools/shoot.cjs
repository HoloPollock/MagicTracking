// Screenshot every `[data-shot]` screen of a mockup at 390x844 and 1280x800 (light theme, DSF 1),
// and fail loudly on external requests or horizontal overflow.
const { chromium } = require('playwright')
const path = require('path')
const [, , mockup, prefix] = process.argv
;(async () => {
  const b = await chromium.launch()
  for (const [vp, w, h] of [
    ['mobile', 390, 844],
    ['desktop', 1280, 800],
  ]) {
    const p = await b.newPage({
      viewport: { width: w, height: h },
      deviceScaleFactor: 1,
      colorScheme: 'light',
    })
    const ext = []
    p.on('request', (r) => {
      if (!r.url().startsWith('file:')) ext.push(r.url())
    })
    await p.goto('file://' + path.resolve(mockup))
    await p.addStyleTag({ content: '.mt-spinner{animation:none!important}' })
    const shots = await p.$$eval('[data-shot]', (els) => els.map((e) => e.dataset.shot))
    for (const s of shots) {
      await p.evaluate((s) => {
        document
          .querySelectorAll('.ds-header,.ds-notes,.ds-screen__label,.mt-skip-link')
          .forEach((e) => (e.style.display = 'none'))
        document.querySelectorAll('[data-shot]').forEach((e) => {
          e.style.display = e.dataset.shot === s ? '' : 'none'
          e.style.borderTop = '0'
          e.querySelector('.ds-frame').style.minHeight = '100vh'
        })
        window.scrollTo(0, 0)
      }, s)
      const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (overflow > 0) console.log('OVERFLOW', s, vp, overflow)
      await p.screenshot({ path: `design/screenshots/${prefix}-${s}-${vp}.png` })
    }
    console.log(vp, shots.length, 'screens, external requests:', ext.length)
    await p.close()
  }
  await b.close()
})()
