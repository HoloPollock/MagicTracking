import {
  adminArchetypeCatalogResponseSchema,
  type AdminArchetype,
} from '../../shared/contracts/archetypes'
import { errorBodySchema } from '../../shared/contracts/errors'
import { expect, test } from './fixtures'
import { endpointPath, signedInLogger } from './logger-stub'

const row = (n: number, displayName: string): AdminArchetype => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  format: 'modern',
  displayName,
  deckCount: n,
  matchCount: n,
  aliases: [],
})

// The refresh re-sorts the list, and browsers drop focus from a row that moves (#573).
test('a rename that saved without an answer shows up, and its row keeps focus', async ({
  page,
}) => {
  await signedInLogger(page, 'admin')
  const [amulet, boros, typo] = [row(1, 'Amulet Titan'), row(2, 'Boros Energy'), row(3, 'Zzet')]
  let archetypes = [amulet, boros, typo]
  let refresh: (() => void) | undefined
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

  await expect.poll(() => refresh).toBeDefined() // the list request is being held
  refresh!()
  await expect(page.getByRole('button', { name: 'Rename Affinity' })).toBeFocused()
})

test('a merge that saved without an answer ends as a success when tried again', async ({
  page,
}) => {
  await signedInLogger(page, 'admin')
  const phoenix = row(8, 'Izzet Phoenix')
  const typo = row(1, 'Izzet Pheonix')
  let archetypes = [phoenix, typo]
  let merges = 0
  await page.route('**/api/v1/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (endpointPath(pathname) === `/archetypes/${typo.id}/merge`) {
      if (++merges === 1) {
        archetypes = [{ ...phoenix, aliases: [{ id: typo.id, displayName: typo.displayName }] }]
        return route.abort()
      }
      const error = { code: 'not_found', message: 'That archetype does not exist.', requestId: 'r' }
      return route.fulfill({ status: 404, json: errorBodySchema.parse({ error }) })
    }
    if (endpointPath(pathname) !== '/archetypes' || searchParams.get('view') !== 'admin') {
      return route.fallback()
    }
    return route.fulfill({ json: adminArchetypeCatalogResponseSchema.parse({ archetypes }) })
  })

  await page.goto('/admin/archetypes')
  await page.getByRole('button', { name: 'Merge Izzet Pheonix into another archetype' }).click()
  await page.getByRole('combobox', { name: 'Merge into' }).click()
  await page.getByRole('option', { name: 'Izzet Phoenix' }).click()
  const merge = page.getByRole('button', { name: 'Merge archetypes' })
  await merge.click()
  await expect(page.getByText("Couldn't merge.")).toBeVisible()

  await merge.click()
  await expect(page.getByText('Merged into Izzet Phoenix')).toBeVisible()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByText("Couldn't merge.")).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Archetypes', level: 1 })).toBeFocused()
  expect(merges).toBe(2)
})
