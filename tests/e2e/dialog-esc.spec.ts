import {
  adminArchetypeCatalogResponseSchema,
  renameArchetypeResponseSchema,
} from '../../shared/contracts/archetypes'
import { matchListResponseSchema, matchResponseSchema } from '../../shared/contracts/matches'
import {
  matchupsResponseSchema,
  playersResponseSchema,
  summaryResponseSchema,
} from '../../shared/contracts/reports'
import {
  inviteListResponseSchema,
  memberListResponseSchema,
  memberSchema,
} from '../../shared/contracts/team'
import { summarizeRecord } from '../../shared/domain/record-summary'
import { expect, test, type Page } from './fixtures'
import { CATALOG, ENERGY, ME, TEAMMATE, endpointPath, signedInLogger } from './logger-stub'

// A dialog stays open while its save runs, so a failure is always seen (#562). Browsers let a page
// cancel Esc only once per user action, so the second real key press closes a native dialog.

const MATCH_ID = 'e1000000-0000-4000-8000-000000000001'
const ARCHETYPE = CATALOG.modern[0]!
const RENAMED = 'Boros Energy (new)'
const priya = { ...TEAMMATE, role: 'member', status: 'active', removedAt: null, isSelf: false }

/** Signs in as an admin and holds the page's one write until `answer` is called. */
async function signedInWithHeldWrite(page: Page) {
  await signedInLogger(page, 'admin')
  let answer!: (ok: boolean) => void
  const answered = new Promise<boolean>((resolve) => (answer = resolve))
  const writes: string[] = []
  let done = false
  // Registered after the logger stub, so it is tried first; anything else falls back to it.
  await page.route('**/api/v1/**', async (route) => {
    const method = route.request().method()
    const { pathname, searchParams } = new URL(route.request().url())
    const path = endpointPath(pathname)
    const call = `${method} ${path}`
    const writeResults: Record<string, object> = {
      [`DELETE /matches/${MATCH_ID}`]: { status: 204 },
      [`PATCH /members/${TEAMMATE.membershipId}`]: {
        json: memberSchema.parse({
          ...priya,
          status: 'removed',
          removedAt: '2026-12-06T00:00:00.000Z',
        }),
      },
      [`PATCH /archetypes/${ARCHETYPE.id}`]: {
        json: renameArchetypeResponseSchema.parse({
          archetype: { ...ARCHETYPE, displayName: RENAMED },
        }),
      },
    }
    if (writeResults[call]) {
      writes.push(call)
      done = await answered
      return route.fulfill(
        done
          ? writeResults[call]
          : { status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r' } } },
      )
    }
    if (method !== 'GET') return route.fallback()
    if (path === `/matches/${MATCH_ID}`) {
      return route.fulfill({
        json: matchResponseSchema.parse({
          id: MATCH_ID,
          reporter: ME,
          deck: { id: ENERGY.id, name: ENERGY.name },
          format: 'modern',
          ownArchetype: ENERGY.archetype,
          opponent: { kind: 'unknown' },
          mode: 'games',
          games: ['W', 'W'],
          outcome: 'W',
          note: null,
          opponentMember: null,
          loggedAt: '2026-12-05T20:00:00.000Z',
          updatedAt: '2026-12-05T20:00:00.000Z',
          version: 1,
          isOwn: true,
        }),
      })
    }
    if (path === '/members') {
      const me = { ...ME, role: 'admin', status: 'active', removedAt: null, isSelf: true }
      return route.fulfill({
        json: memberListResponseSchema.parse({ members: done ? [me] : [me, priya] }),
      })
    }
    if (path === '/invites') {
      return route.fulfill({ json: inviteListResponseSchema.parse({ invites: [] }) })
    }
    if (path === '/archetypes' && searchParams.get('view') === 'admin') {
      const { id, format, displayName } = ARCHETYPE
      const row = { id, format, displayName: done ? RENAMED : displayName }
      return route.fulfill({
        json: adminArchetypeCatalogResponseSchema.parse({
          archetypes: [{ ...row, deckCount: 1, matchCount: 2, aliases: [] }],
        }),
      })
    }
    // Results, where a deleted match lands.
    if (path === '/matches') {
      return route.fulfill({ json: matchListResponseSchema.parse({ items: [], nextCursor: null }) })
    }
    if (path === '/reports/summary') {
      const summary = summarizeRecord({ wins: 0, losses: 0, draws: 0 })
      return route.fulfill({
        json: summaryResponseSchema.parse({ ...summary, excludedTeammateGames: 0 }),
      })
    }
    if (path === '/reports/matchups') {
      const groupBy = searchParams.get('groupBy')
      return route.fulfill({
        json: matchupsResponseSchema.parse({ groupBy, rows: [], excludedTeammateGames: 0 }),
      })
    }
    if (path === '/reports/players') {
      return route.fulfill({
        json: playersResponseSchema.parse({ rows: [], excludedTeammateGames: 0 }),
      })
    }
    return route.fallback()
  })
  return { answer, writes }
}

const cases = [
  {
    name: 'Delete match',
    path: `/matches/${MATCH_ID}`,
    opener: 'Delete match',
    confirm: 'Delete match',
    error: "Couldn't delete the match",
    success: async (page: Page) => {
      await expect(page.getByText('Match deleted')).toBeVisible()
      await expect(page.locator('#main')).toBeFocused()
    },
  },
  {
    name: 'Remove from team',
    path: '/team',
    opener: /^Remove Priya/,
    confirm: /^Remove/,
    error: "Couldn't save the change",
    success: async (page: Page) => {
      await expect(page.getByText('Priya was removed')).toBeVisible()
      await expect(page.locator('#main')).toBeFocused() // the row's Remove button is gone
    },
  },
  {
    name: 'Rename archetype',
    path: '/admin/archetypes',
    opener: 'Rename Boros Energy',
    confirm: 'Save name',
    typed: RENAMED,
    error: "Couldn't save the name",
    success: async (page: Page) => {
      await expect(page.getByRole('button', { name: `Rename ${RENAMED}` })).toBeFocused()
    },
  },
]

for (const { name, path, opener, confirm, typed, error, success } of cases) {
  const openDialog = async (page: Page) => {
    await page.goto(path)
    await page.getByRole('button', { name: opener }).click()
    const dialog = page.locator('dialog[open]')
    await expect(dialog).toBeVisible()
    return dialog
  }
  const confirmThenEscTwice = async (page: Page) => {
    const held = await signedInWithHeldWrite(page)
    const dialog = await openDialog(page)
    if (typed) await dialog.getByLabel('New name').fill(typed)
    await dialog.getByRole('button', { name: confirm }).click()
    await expect.poll(() => held.writes.length).toBe(1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    return { ...held, dialog }
  }

  test(`${name}: Esc twice while saving keeps the dialog, so a failure shows`, async ({ page }) => {
    const { answer, dialog, writes } = await confirmThenEscTwice(page)
    answer(false)
    await expect(dialog.getByText(error)).toBeVisible()
    // Enter retries the save rather than closing the dialog.
    await expect(dialog.getByRole('button', { name: confirm })).toBeFocused()
    if (typed) await expect(dialog.getByLabel('New name')).toHaveValue(typed)
    expect(writes).toHaveLength(1)
  })

  test(`${name}: Esc twice while saving still ends in the normal success`, async ({ page }) => {
    const { answer, dialog } = await confirmThenEscTwice(page)
    await expect(dialog).toBeVisible()
    answer(true)
    await success(page)
    await expect(dialog).toHaveCount(0)
  })

  test(`${name}: when idle, Esc or a native close closes it and returns focus`, async ({
    page,
  }) => {
    await signedInWithHeldWrite(page)
    const dialog = await openDialog(page)
    const trigger = page.getByRole('button', { name: opener })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Safari doesn't focus a clicked button, so the browser has nothing to return focus to.
    await trigger.evaluate((el) => {
      const button = el as unknown as { blur(): void; click(): void }
      button.blur()
      button.click()
    })
    await expect(dialog).toBeVisible()
    await dialog.evaluate((el) => (el as unknown as { close(): void }).close())
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })
}
