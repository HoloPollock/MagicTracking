/* global process, console */
// Screenshots design mockups in WebKit (Safari's engine) for the "Safari (WebKit)" workflow.
// Usage: node scripts/agents/webkit-shots.mjs <out-dir> <mockup.html>...
// Each mockup is shot at 390 and 1280 wide, light and dark, full page. Prints one line per shot
// and fails if a page errors, makes a non-file request, or has an image that didn't load.
import { mkdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { webkit } from '@playwright/test'

const [outDir, ...pages] = process.argv.slice(2)
if (!outDir || pages.length === 0) {
  console.error('Usage: node scripts/agents/webkit-shots.mjs <out-dir> <mockup.html>...')
  process.exit(2)
}
mkdirSync(outDir, { recursive: true })
const browser = await webkit.launch()
let failed = 0
for (const page of pages) {
  for (const width of [390, 1280]) {
    for (const colorScheme of ['light', 'dark']) {
      const ctx = await browser.newContext({ viewport: { width, height: 844 }, colorScheme })
      const tab = await ctx.newPage()
      const problems = []
      tab.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
      tab.on('request', (r) => {
        if (!r.url().startsWith('file:') && !r.url().startsWith('data:'))
          problems.push(`request: ${r.url()}`)
      })
      await tab.goto(pathToFileURL(resolve(page)).href, { waitUntil: 'load' })
      const broken = await tab.$$eval('img', (imgs) =>
        imgs.filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src')),
      )
      for (const src of broken) problems.push(`image not drawn: ${src}`)
      const file = `${outDir}/${basename(page, '.html')}-${width}-${colorScheme}.png`
      await tab.screenshot({ path: file, fullPage: true })
      console.log(
        `${problems.length ? 'FAIL' : 'ok  '} ${file}${problems.length ? ` (${problems.join('; ')})` : ''}`,
      )
      failed += problems.length ? 1 : 0
      await ctx.close()
    }
  }
}
await browser.close()
process.exit(failed ? 1 : 0)
