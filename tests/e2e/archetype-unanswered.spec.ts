import {
  adminArchetypeCatalogResponseSchema,
  type AdminArchetype,
} from '../../shared/contracts/archetypes'
import { expect, test } from './fixtures'
import { endpointPath, signedInLogger } from './logger-stub'

// The refresh re-sorts the list, and browsers drop focus from a row that moves (#573).
test('a rename that saved without an answer shows up, and its row keeps focus', async ({
  page,
}) => {
  await signedInLogger(page, 'admin')
  const row = (n: number, displayName: string): AdminArchetype => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    format: 'modern',
    displayName,
    deckCount: n,
    matchCount: n,
    aliases: [],
  })
  const [amulet, boros, typo] = [row(1, 'Amulet Titan'), row(2, 'Boros Energy'), row(3, 'Zzet')]
  let archetypes = [amulet, boros, typo]
  let refresh = () => {}
  await page.route('**/api/v1/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (route.request().method() === 'PATCH') {
      archetypes = [{ ...typo, displayName: 'Affinity' }, amulet, boros]
      return route.abort()
    }
    if (endpointPath(pathname) !== '/archetypes' || searchParams.get('view') !== 'admin') {
      return route.fallback()
    }
    if (archetypes[0] !== amulet) await new Promise<void>((resolve) => (refresh = resolve))
    return route.fulfill({ json: adminArchetypeCatalogResponseSchema.parse({ archetypes }) })
  })

  await page.goto('/admin/archetypes')
  await page.getByRole('button', { name: 'Rename Zzet' }).click()
  await page.getByLabel('New name').fill('Affinity')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.getByText("Couldn't save the name.")).toBeVisible()
  await expect(page.getByLabel('New name')).toHaveValue('Affinity')
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('button', { name: 'Rename Zzet' })).toBeFocused()

  refresh()
  await expect(page.getByRole('button', { name: 'Rename Affinity' })).toBeFocused()
})
