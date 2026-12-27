import { expect, test, type Page } from './fixtures'

const words = (page: Page) => page.getByText('Loading the app…')
const reload = (page: Page) => page.getByRole('link', { name: 'Reload the page' })
const refuse = async (page: Page, files: string) => {
  await page.context().route(files, (route) => route.fulfill({ status: 403, body: 'challenge' }))
  return () => page.context().unroute(files)
}

// `index` is the app itself; the other is a shared script it imports before any of its own code runs.
for (const script of ['index', 'FieldError']) {
  test(`with ${script} refused, the page says so, and its reload link opens the app once it downloads (in Safari, only for index)`, async ({
    page,
    browserName,
  }) => {
    const allow = await refuse(page, `**/assets/${script}-*.js`)
    await page.goto('/privacy?from=link')
    await expect(words(page)).toBeVisible()
    await expect(page.getByText("If this message stays, part of the app didn't")).toBeVisible()

    const reloaded = page.waitForEvent('load')
    await reload(page).click()
    await reloaded
    await expect(words(page)).toBeVisible()
    await expect(page).toHaveURL('/privacy?from=link')

    if (browserName === 'webkit' && script !== 'index') return
    await allow()
    await reload(page).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await expect(page).toHaveURL('/privacy?from=link')
    await expect(words(page)).toHaveCount(0)
  })
}

test('with a shared script refused in two tabs, another new tab opens the app once it downloads', async ({
  page,
  context,
}) => {
  const allow = await refuse(page, '**/assets/FieldError-*.js')
  const second = await context.newPage()
  for (const tab of [page, second]) {
    await tab.goto('/privacy')
    await expect(words(tab)).toBeVisible()
    await expect(tab.getByText('open the app in a new tab')).toBeVisible()
  }

  await allow()
  const third = await context.newPage()
  await third.goto('/privacy')
  await expect(third.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
})

test('with the stylesheet refused too, the mark keeps its size and dark mode has a dark page', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await refuse(page, '**/assets/index-*')
  await page.goto('/login')
  await expect(words(page)).toBeVisible()
  await expect(reload(page)).toBeVisible()
  const mark = (await page.locator('h1 svg').boundingBox())!
  expect([mark.width, mark.height]).toEqual([36, 36])
  const colours = await page.evaluate<string[]>(`{
    const probe = document.createElement('i')
    document.body.append(probe)
    const read = (value) => ((probe.style.color = value), getComputedStyle(probe).color)
    const result = [read('Canvas'), read('CanvasText'), getComputedStyle(document.body).color]
    result
  }`)
  expect(colours[1]).toBe(colours[2])
  const [canvas, text] = colours.map((c) => Number(/\d+/.exec(c)![0]))
  expect(canvas).toBeLessThan(text!)
})

test('the wordmark stays where it is when the app replaces the words', async ({ page }) => {
  let start!: () => void
  const started = new Promise<void>((resolve) => (start = resolve))
  await page.route('**/assets/index-*.js', async (route) => {
    await started
    await route.continue()
  })
  await page.route('**/api/v1/**', () => new Promise(() => undefined))
  await page.goto('/decks', { waitUntil: 'commit' })
  await expect(words(page)).toBeVisible()
  const mark = page.locator('.mt-wordmark svg')
  await page.waitForFunction(
    'getComputedStyle(document.querySelector(".mt-auth")).display === "flex"',
  )
  const before = await mark.boundingBox()
  start()
  await expect(page.getByText('Loading your team…')).toBeVisible()
  await expect(words(page)).toHaveCount(0)
  expect(await mark.boundingBox()).toEqual(before)
})
