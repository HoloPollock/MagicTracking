import {
  adminArchetypeCatalogResponseSchema,
  type AdminArchetype,
} from '../../shared/contracts/archetypes'
import { formatSchema } from '../../shared/contracts/common'
import { expect, test } from './fixtures'
import { endpointPath, signedInLogger } from './logger-stub'

// Back can change the format under an open dialog, which then offered the other format (#581).
test('Back to another format closes an open merge dialog', async ({ page }) => {
  await signedInLogger(page, 'admin')
  await page.route('**/api/v1/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (endpointPath(pathname) !== '/archetypes' || searchParams.get('view') !== 'admin') {
      return route.fallback()
    }
    const format = formatSchema.parse(searchParams.get('format'))
    const archetypes = [1, 2].map((n): AdminArchetype => ({
      id: `00000000-0000-4000-8000-00000000000${n}`,
      format,
      displayName: `${format} deck ${n}`,
      deckCount: n,
      matchCount: n,
      aliases: [],
    }))
    return route.fulfill({ json: adminArchetypeCatalogResponseSchema.parse({ archetypes }) })
  })

  await page.goto('/admin/archetypes')
  await page.getByRole('radio', { name: 'Pioneer' }).click()
  await expect(page.getByRole('rowheader', { name: 'pioneer deck 1' })).toBeVisible()
  const more = page.getByRole('button', { name: /^More/ }) // the phone's menu
  if (await more.isVisible()) await more.click()
  await page.getByRole('link', { name: 'Archetypes' }).click()
  await page.getByRole('button', { name: 'Merge modern deck 1 into another archetype' }).click()
  const dialog = page.getByRole('dialog', { name: 'Merge “modern deck 1”' })
  await expect(dialog).toBeVisible()

  await page.goBack()
  await expect(page.getByRole('rowheader', { name: 'pioneer deck 1' })).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Archetypes', level: 1 })).toBeFocused()
})
