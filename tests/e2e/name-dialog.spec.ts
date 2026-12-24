import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { endpointPath, ME, signedInLogger } from './logger-stub'

// The shared dialog helper (#633) with real key presses and taps, through "Your name".

/** Opens "Your name" with the save held until `answer` is called. */
async function openName(page: Page, isMobile: boolean) {
  await signedInLogger(page)
  let answer!: (ok: boolean) => void
  const answered = new Promise<boolean>((resolve) => (answer = resolve))
  await page.route('**/me/name', async (route) => {
    expect(endpointPath(new URL(route.request().url()).pathname)).toBe('/me/name')
    return (await answered)
      ? route.fulfill({ json: { ...ME, displayName: 'Mina', role: 'member' } })
      : route.fulfill({
          status: 500,
          json: { error: { code: 'internal', message: 'x', requestId: 'r' } },
        })
  })
  await page.goto('/')
  if (isMobile) await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: /^Your name/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Your name' })
  await expect(dialog.getByLabel('Your name on this team')).toBeFocused()
  return { dialog, answer }
}

for (const focus of ['Save', 'Cancel'] as const) {
  test(`Esc twice while saving keeps the dialog, with focus still on ${focus}`, async ({
    page,
    isMobile,
  }) => {
    const { dialog, answer } = await openName(page, isMobile)
    await dialog.getByLabel('Your name on this team').fill('Mina')
    await page.keyboard.press('Enter')
    const saving = dialog.getByRole('button', { name: 'Saving…' })
    await expect(saving).toBeFocused()
    const cancel = dialog.getByRole('button', { name: 'Cancel' })
    if (focus === 'Cancel') await cancel.focus()

    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await expect(focus === 'Cancel' ? cancel : saving).toBeFocused()

    answer(false)
    await expect(dialog.getByText("Couldn't save your name")).toBeVisible()
    await expect(dialog.getByLabel('Your name on this team')).toHaveValue('Mina')
  })
}

test('a tap outside closes it and returns focus', async ({ page, isMobile }) => {
  const { dialog } = await openName(page, isMobile)
  if (isMobile) await page.touchscreen.tap(5, 5)
  else await page.mouse.click(5, 5)
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: isMobile ? 'More' : /^Your name/ })).toBeFocused()
})

test('a drag that starts in the field and ends outside keeps it open', async ({
  page,
  isMobile,
}) => {
  const { dialog } = await openName(page, isMobile)
  const box = (await dialog.getByLabel('Your name on this team').boundingBox())!
  await page.mouse.move(box.x + 20, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(5, 5)
  await page.mouse.up()
  await expect(dialog).toBeVisible()
})
