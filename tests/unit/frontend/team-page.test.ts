// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import type { BootstrapResponse } from '../../../shared/contracts/bootstrap'
import type { Invite, Member } from '../../../shared/contracts/team'
import App from '../../../src/App.vue'
import { CONNECTION_TEXT, RETRY_TEXT } from '../../../src/lib/errorText'
import { SAVE_TIMEOUT_MS } from '../../../src/composables/useMatchDraft'
import { LAST_TEAM_KEY, onClearTeamState, useSession } from '../../../src/composables/useSession'
import { leftTeam } from '../../../src/composables/useWelcome'
import { createAppRouter } from '../../../src/router'
import { installSessionGuards } from '../../../src/router/guards'
import {
  bootstrapFixture,
  readySession,
  API_PREFIX,
  TEST_TEAM_ID,
  teamRoute,
} from './session-fixture'

// A page left mounted would re-render for the next test's session under the next test's router.
enableAutoUnmount(afterEach)

const me = bootstrapFixture.viewer.membershipId
const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const member = (n: number, over: Partial<Member> = {}): Member => ({
  membershipId: uid(n),
  displayName: `Player ${n}`,
  role: 'member',
  status: 'active',
  removedAt: null,
  isSelf: false,
  ...over,
})
const self = (role: Member['role']) =>
  member(0, { membershipId: me, displayName: 'Sam', role, isSelf: true })
const invite = (over: Partial<Invite> = {}): Invite => ({
  id: uid(9),
  creator: { membershipId: me, displayName: 'Sam' },
  status: 'active',
  expiresAt: null,
  createdAt: '2026-12-05T06:00:00.000Z',
  revokedAt: null,
  ...over,
})
const TOKEN = 'q7Hf2abcdefghijklmnopqrstuvwxyz0123456789ABC'
const json = (status: number, body: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const ROLES = {
  member: { canInvite: false, canManageMembers: false, canManageArchetypes: false },
  team_sharer: { canInvite: true, canManageMembers: false, canManageArchetypes: false },
  admin: { canInvite: true, canManageMembers: true, canManageArchetypes: true },
} as const
type Answer = (method: string, path: string, body: unknown) => Response | undefined

async function mountTeam(
  role: keyof typeof ROLES,
  roster: Member[],
  invites: Invite[] = [],
  answer: Answer = () => undefined,
  flags: Partial<BootstrapResponse['flags']> = {},
) {
  const boot: Partial<BootstrapResponse> = {
    viewer: { ...bootstrapFixture.viewer, role },
    capabilities: ROLES[role],
    flags: { ...bootstrapFixture.flags, ...flags },
  }
  await readySession(boot)
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = url.replace(API_PREFIX, '')
    const res = answer(method, path, init?.body ? JSON.parse(String(init.body)) : undefined)
    if (res) return res
    if (path === '/members') return json(200, { members: roster })
    if (path === '/invites') return json(200, { invites })
    if (path === '/bootstrap') return json(200, { ...bootstrapFixture, ...boot })
    throw new Error(`unexpected ${method} ${path}`)
  })
  vi.stubGlobal('fetch', fetch)
  const router = createAppRouter(createMemoryHistory())
  installSessionGuards(router)
  await router.push(teamRoute('/team'))
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  const calls = () =>
    fetch.mock.calls.map(([u, i]) => `${i?.method ?? 'GET'} ${String(u).replace(API_PREFIX, '')}`)
  return Object.assign(wrapper, { fetch, calls, router })
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

const byText = (text: string, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  )
const byLabel = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
const sheet = () => document.querySelector('dialog')!
const roster = [
  self('member'),
  member(1, { role: 'admin' }),
  member(2, { status: 'removed', removedAt: '2026-11-28T10:00:00.000Z' }),
]

describe('team page: who sees what', () => {
  it('shows a member the roster only, with no invite or member actions', async () => {
    const w = await mountTeam('member', roster)
    // The shell's own teams read (for the switcher) is not the page's.
    expect(w.calls().filter((c) => c !== 'GET /teams')).toEqual(['GET /members'])
    expect(w.get('h1').text()).toBe('Test Team')
    expect(w.text()).toContain('Only team sharers and admins can invite people.')
    expect(w.text()).toContain('Members · 2 active')
    expect(w.text()).toContain('Sam (you)')
    expect(w.text()).not.toContain('Invite links')
    expect(byText('Change role')).toBeUndefined()
    expect(byText('Remove')).toBeUndefined()
    byText('Former members (1)')!.click()
    await flushPromises()
    expect(w.text()).toContain('Removed')
    expect(byText('Restore access')).toBeUndefined()
  })

  it('shows a team sharer their links with Revoke on active ones, and no member actions', async () => {
    const w = await mountTeam(
      'team_sharer',
      [self('team_sharer'), member(1)],
      [invite(), invite({ id: uid(8), status: 'expired', expiresAt: '2026-12-01T00:00:00.000Z' })],
    )
    expect(w.text()).toContain('You can invite people. Only admins change roles or remove members.')
    expect(w.text()).toContain('Links you created')
    expect(w.findAll('button').filter((b) => b.text() === 'Revoke')).toHaveLength(1)
    expect(byLabel('Revoke invite link created by You, Never expires')).not.toBeNull()
    expect(byText('Change role')).toBeUndefined()
  })

  it('shows a team sharer with no links the empty state', async () => {
    const w = await mountTeam('team_sharer', [self('team_sharer')])
    expect(w.text()).toContain('No invite links yet')
  })

  it('shows an admin every action, including Restore access for former members', async () => {
    const w = await mountTeam(
      'admin',
      [self('admin'), member(1), member(2, { status: 'removed' })],
      [
        invite({ creator: { membershipId: uid(1), displayName: 'Player 1' } }),
        invite({ id: uid(8), status: 'revoked', revokedAt: '2026-12-02T00:00:00.000Z' }),
      ],
    )
    expect(w.text()).toContain('All links on the team')
    expect(byLabel('Change role for Player 1')).not.toBeNull()
    expect(byLabel('Remove Sam from the team')).not.toBeNull()
    expect(byLabel('Restore access for Player 2')).not.toBeNull()
    expect(byLabel('Revoke invite link created by Player 1, Never expires')).not.toBeNull()
    expect(w.findAll('button').filter((b) => b.text() === 'Revoke')).toHaveLength(1)
  })

  it('titles every invite row "Invite link" and states expired or revoked once, in the date line', async () => {
    const w = await mountTeam(
      'admin',
      [self('admin')],
      [
        invite(),
        invite({ id: uid(7), status: 'expired', expiresAt: '2026-12-01T00:00:00.000Z' }),
        invite({ id: uid(8), status: 'revoked', revokedAt: '2026-12-02T00:00:00.000Z' }),
      ],
    )
    const rows = w.get('[aria-labelledby="tm-invites"]').findAll('li')
    expect(rows.map((r) => r.get('.mt-deck-picker__name').text())).toEqual([
      'Invite link',
      'Invite link',
      'Invite link',
    ])
    // Owner on #359, mockup 95 (#362): no badge; the date line alone carries the status.
    expect(rows.map((r) => r.findAll('.mt-badge'))).toEqual([[], [], []])
    const count = (text: string, word: string) => text.split(word).length - 1
    expect(count(rows[1]!.text(), 'Expired')).toBe(1)
    expect(count(rows[2]!.text(), 'Revoked')).toBe(1)
    const meta = rows.map((r) => r.get('.mt-deck-picker__meta').text())
    expect(meta[0]).toBe('Created by You · Never expires')
    expect(meta[1]).toMatch(/^Created by You · Expired \S/)
    expect(meta[2]).toMatch(/^Created by You · Revoked \S/)
  })

  it('states an active link with an expiry date as "Expires <date>", and still offers Revoke', async () => {
    const w = await mountTeam(
      'admin',
      [self('admin')],
      [invite({ expiresAt: '2099-12-10T12:00:00.000Z' })],
    )
    const row = w.get('[aria-labelledby="tm-invites"]').get('li')
    const meta = row.get('.mt-deck-picker__meta').text()
    expect(meta).toMatch(/^Created by You · Expires \S/)
    expect(row.text().split('Expires').length - 1).toBe(1)
    expect(row.text()).not.toContain('Expired')
    expect(row.text()).not.toContain('Never expires')
    const expiry = meta.replace('Created by You · ', '')
    expect(byLabel(`Revoke invite link created by You, ${expiry}`)).not.toBeNull()
  })

  it('offers Try again when loading fails', async () => {
    let up = false
    const w = await mountTeam('member', roster, [], (m, p) =>
      !up && p === '/members'
        ? json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } })
        : undefined,
    )
    expect(w.text()).toContain("Couldn't load the team")
    up = true
    byText('Try again')!.click()
    await flushPromises()
    expect(w.text()).toContain('Members · 2 active')
  })
})

describe('team page: invite links', () => {
  it('shows a new link once as <origin>/join#<token>, and drops it on close', async () => {
    const created: unknown[] = []
    const w = await mountTeam('team_sharer', [self('team_sharer')], [], (m, p, body) => {
      if (m !== 'POST') return undefined
      created.push(body)
      return json(201, { ...invite(), token: TOKEN })
    })
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    byText('Create invite link')!.click()
    await flushPromises()
    expect(sheet().textContent).toContain('Create invite link')
    byText('Never', sheet())!.click()
    await flushPromises()
    byText('Create link', sheet())!.click()
    await flushPromises()
    expect(created).toEqual([{ expiresIn: 'never' }])
    const link = `${window.location.origin}/join#${TOKEN}`
    expect((sheet().querySelector('input') as HTMLInputElement).value).toBe(link)
    expect(sheet().textContent).toContain('Invite link · never expires')
    byText('Copy link', sheet())!.click()
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(link)
    expect(byText('Copied', sheet())).toBeDefined()
    expect(sheet().textContent).toContain('Link copied.')
    // The list never carries the token.
    expect(w.get('.tm-list').text()).not.toContain(TOKEN)
    byText('Done', sheet())!.click()
    await flushPromises()
    expect(sheet().hasAttribute('open')).toBe(false)
    expect(document.body.innerHTML).not.toContain(TOKEN)
    expect(w.text()).not.toContain(TOKEN)
  })

  it('confirms Revoke with Cancel focused, then sends DELETE and refreshes', async () => {
    const w = await mountTeam('team_sharer', [self('team_sharer')], [invite()], (m) =>
      m === 'DELETE' ? json(204, null) : undefined,
    )
    byText('Revoke')!.click()
    await flushPromises()
    expect(sheet().getAttribute('role')).toBe('alertdialog')
    expect(sheet().textContent).toContain('Revoke this invite link?')
    expect(document.activeElement).toBe(byText('Cancel', sheet()))
    byText('Revoke link', sheet())!.click()
    await flushPromises()
    expect(w.calls().slice(-3)).toEqual([
      `DELETE /invites/${uid(9)}`,
      'GET /members',
      'GET /invites',
    ])
    expect(sheet().hasAttribute('open')).toBe(false)
  })
})

describe('team page: members', () => {
  it('saves a new role and refreshes the roster', async () => {
    const sent: unknown[] = []
    const w = await mountTeam('admin', [self('admin'), member(1)], [], (m, p, body) => {
      if (m !== 'PATCH') return undefined
      sent.push([p, body])
      return json(200, member(1, { role: 'team_sharer' }))
    })
    byLabel('Change role for Player 1')!.click()
    await flushPromises()
    expect(sheet().textContent).toContain('Role for Player 1')
    const listbox = sheet().querySelector<HTMLElement>('[role="listbox"]')!
    expect(document.activeElement).toBe(listbox)
    listbox.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    await flushPromises()
    expect(listbox.getAttribute('aria-activedescendant')).toBe('tm-role-team_sharer')
    byText('Save role', sheet())!.click()
    await flushPromises()
    expect(sent).toEqual([[`/members/${uid(1)}`, { role: 'team_sharer' }]])
    expect(w.calls().at(-1)).toBe('GET /invites')
  })

  it('shows the last-admin message and keeps the sheet open on a LAST_ADMIN refusal', async () => {
    const w = await mountTeam('admin', [self('admin')], [], (m) =>
      m === 'PATCH'
        ? json(422, {
            error: {
              code: 'validation_failed',
              message: 'x',
              requestId: 'r',
              fieldErrors: { role: [{ code: 'last_admin', message: 'x' }] },
            },
          })
        : undefined,
    )
    byLabel('Change role for Sam')!.click()
    await flushPromises()
    expect(sheet().textContent).toContain('Role for Sam (you)')
    sheet().querySelector<HTMLElement>('#tm-role-member')!.click()
    await flushPromises()
    byText('Save role', sheet())!.click()
    await flushPromises()
    expect(sheet().hasAttribute('open')).toBe(true)
    expect(sheet().textContent).toContain("You're the only admin")
    expect(w.text()).toContain('Admin') // the roster is unchanged
  })

  it.each([
    [
      'a server error',
      () => json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } }),
      'Try again. If it keeps failing, reload the page.',
    ],
    [
      'no connection',
      () => {
        throw new TypeError('offline')
      },
      'Check your connection and try again.',
    ],
  ])("says “Couldn't save the change” on %s", async (_, fail, text) => {
    await mountTeam('admin', [self('admin'), member(1)], [], (m) =>
      m === 'PATCH' ? fail() : undefined,
    )
    byLabel('Change role for Sam')!.click()
    await flushPromises()
    sheet().querySelector<HTMLElement>('#tm-role-team_sharer')!.click()
    byText('Save role', sheet())!.click()
    await flushPromises()
    const alert = sheet().querySelector('[role="alert"]')?.textContent
    expect(alert).toContain("Couldn't save the change")
    expect(alert).toContain(text)
    expect(alert).not.toContain('boom')
  })

  it('confirms Remove, then shows who was removed', async () => {
    const w = await mountTeam('admin', [self('admin'), member(1)], [], (m) =>
      m === 'PATCH' ? json(200, member(1, { status: 'removed' })) : undefined,
    )
    byLabel('Remove Player 1 from the team')!.click()
    await flushPromises()
    expect(sheet().textContent).toContain('Remove Player 1 from the team?')
    expect(document.activeElement).toBe(byText('Cancel', sheet()))
    byText('Remove from team', sheet())!.click()
    await flushPromises()
    expect(w.get('[role="status"]').text()).toContain('Player 1 was removed')
  })

  it('sends one request when confirm is pressed again while the first is pending', async () => {
    let answer!: (r: Response) => void
    const w = await mountTeam('admin', [self('admin'), member(1)], [], (m) =>
      m === 'PATCH' ? (new Promise((r) => (answer = r)) as unknown as Response) : undefined,
    )
    byLabel('Remove Player 1 from the team')!.click()
    await flushPromises()
    byText('Remove from team', sheet())!.click()
    await flushPromises()
    byText('Removing…', sheet())!.click()
    await flushPromises()
    answer(json(200, member(1, { status: 'removed' })))
    await flushPromises()
    expect(w.calls().filter((c) => c.startsWith('PATCH'))).toHaveLength(1)
  })

  it('ends access when you remove yourself', async () => {
    const w = await mountTeam('admin', [self('admin'), member(1, { role: 'admin' })], [], (m) =>
      m === 'PATCH' ? json(200, self('admin')) : undefined,
    )
    byLabel('Remove Sam from the team')!.click()
    await flushPromises()
    byText('Remove from team', sheet())!.click()
    await flushPromises()
    expect(useSession().status.value).toBe('team-removed')
    expect(useSession().bootstrap.value).toBeNull()
    // This team's access-removed page replaces the app in place (MULTI_TEAM §2).
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("You're no longer on this team"),
    )
    expect(w.router.currentRoute.value.name).toBe('team')
    expect(document.body.textContent).not.toContain('Loading your team')
    expect(document.body.textContent).not.toContain('was removed')
  })

  it('follows your own demotion: fresh capabilities first, then the roster for the new role', async () => {
    let demoted = false
    const w = await mountTeam(
      'admin',
      [self('admin'), member(1, { role: 'admin' })],
      [],
      (m, p) => {
        if (m === 'PATCH') {
          demoted = true
          return json(200, self('member'))
        }
        if (p === '/bootstrap' && demoted) {
          return json(200, {
            ...bootstrapFixture,
            viewer: { ...bootstrapFixture.viewer, role: 'member' },
            capabilities: ROLES.member,
          })
        }
        if (p === '/members' && demoted) {
          return json(200, { members: [self('member'), member(1, { role: 'admin' })] })
        }
        return undefined
      },
    )
    byLabel('Change role for Sam')!.click()
    await flushPromises()
    sheet().querySelector<HTMLElement>('#tm-role-member')!.click()
    byText('Save role', sheet())!.click()
    await flushPromises()
    expect(w.calls().slice(-2)).toEqual(['GET /bootstrap', 'GET /members'])
    expect(byText('Change role')).toBeUndefined()
    expect(w.text()).toContain('Only team sharers and admins can invite people.')
  })

  it('keeps the page when the session refresh after your role change fails', async () => {
    const w = await mountTeam(
      'admin',
      [self('admin'), member(1, { role: 'admin' })],
      [],
      (m, p) => {
        if (m === 'PATCH') return json(200, self('team_sharer'))
        if (p === '/bootstrap')
          return json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } })
        return undefined
      },
    )
    byLabel('Change role for Sam')!.click()
    await flushPromises()
    sheet().querySelector<HTMLElement>('#tm-role-team_sharer')!.click()
    byText('Save role', sheet())!.click()
    await flushPromises()
    expect(useSession().status.value).toBe('ready')
    expect(w.get('h1').text()).toBe('Test Team')
  })

  it.each([
    ['access_removed', 403, 'team'],
    ['forbidden', 403, 'team'],
    ['unauthenticated', 401, 'login'],
  ])(
    'ends the session when the refresh after your role change answers %s',
    async (code, status, route) => {
      const w = await mountTeam(
        'admin',
        [self('admin'), member(1, { role: 'admin' })],
        [],
        (m, p) => {
          if (m === 'PATCH') return json(200, self('team_sharer'))
          if (p === '/bootstrap')
            return json(status, { error: { code, message: 'x', requestId: 'r' } })
          return undefined
        },
      )
      byLabel('Change role for Sam')!.click()
      await flushPromises()
      sheet().querySelector<HTMLElement>('#tm-role-team_sharer')!.click()
      byText('Save role', sheet())!.click()
      await flushPromises()
      expect(useSession().bootstrap.value).toBeNull()
      await vi.waitFor(() => expect(w.router.currentRoute.value.name).toBe(route))
      // No roster or links reload once the refresh ended access.
      expect(w.calls().slice(w.calls().indexOf('GET /bootstrap'))).not.toContain('GET /members')
      expect(byText('Change role')).toBeUndefined()
    },
  )

  it('restores a former member', async () => {
    const sent: unknown[] = []
    await mountTeam(
      'admin',
      [self('admin'), member(2, { status: 'removed' })],
      [],
      (m, p, body) => {
        if (m !== 'PATCH') return undefined
        sent.push(body)
        return json(200, member(2))
      },
    )
    byText('Former members (1)')!.click()
    await flushPromises()
    byLabel('Restore access for Player 2')!.click()
    await flushPromises()
    expect(sent).toEqual([{ status: 'active' }])
  })

  it.each([
    ['the Former members toggle while others are left', 2, 'Former members (1)'],
    ['the Members heading once nobody is left', 1, 'Members'],
  ])('moves focus to %s after a restore', async (_, count, target) => {
    const removed = [2, 3].slice(0, count).map((n) => member(n, { status: 'removed' }))
    const roster = [self('admin'), ...removed]
    await mountTeam('admin', roster, [], (m) => {
      if (m !== 'PATCH') return undefined
      roster[1] = member(2)
      return json(200, roster[1])
    })
    byText(`Former members (${count})`)!.click()
    await flushPromises()
    const button = byLabel('Restore access for Player 2')!
    button.focus()
    button.click()
    await flushPromises()
    expect(byLabel('Restore access for Player 2')).toBeFalsy()
    expect(document.activeElement?.textContent?.trim().startsWith(target)).toBe(true)
  })

  it.each([
    [
      'a server error',
      () => json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } }),
      RETRY_TEXT,
    ],
    [
      'no connection',
      () => {
        throw new TypeError('offline')
      },
      CONNECTION_TEXT,
    ],
  ])('explains a failed restore after %s with fixed text', async (_, fail, text) => {
    await mountTeam('admin', [self('admin'), member(2, { status: 'removed' })], [], (m) =>
      m === 'PATCH' ? fail() : undefined,
    )
    byText('Former members (1)')!.click()
    await flushPromises()
    byLabel('Restore access for Player 2')!.click()
    await flushPromises()
    const alert = document.querySelector('[role="alert"]')!.textContent
    expect(alert).toContain("Couldn't restore access")
    expect(alert).toContain(text)
    expect(alert).not.toContain('boom')
  })

  it('explains a failed invite link with fixed text', async () => {
    await mountTeam('team_sharer', [self('team_sharer')], [], (m) =>
      m === 'POST'
        ? json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } })
        : undefined,
    )
    byText('Create invite link')!.click()
    await flushPromises()
    byText('Create link', sheet())!.click()
    await flushPromises()
    expect(sheet().textContent).toContain(RETRY_TEXT)
    expect(sheet().textContent).not.toContain('boom')
  })
})

describe('team page: leaving (multiTeam)', () => {
  const OTHER = uid(7)
  const other = { teamId: OTHER, name: 'Other Team', role: 'member', displayName: 'Sam' }
  const flags = { multiTeam: true }
  /** `DELETE /me` answers `leave`; `GET /teams` lists `teams`. */
  const leaving =
    (leave: () => Response, teams: unknown[] = [other]): Answer =>
    (method, path) => {
      if (method === 'DELETE' && path === '/me') return leave()
      if (path === '/teams')
        return json(200, { teams, flags: { ...bootstrapFixture.flags, ...flags } })
      return undefined
    }
  const lastAdmin = () =>
    json(422, {
      error: {
        code: 'validation_failed',
        message: 'x',
        requestId: 'r',
        fieldErrors: { body: [{ code: 'last_admin', message: 'x' }] },
      },
    })
  afterEach(() => {
    localStorage.clear()
    leftTeam.value = null
  })

  it('has no leave section with the flag off', async () => {
    await mountTeam('member', roster)
    expect(document.body.textContent).not.toContain('Leave this team')
    expect(byText('Leave team')).toBeUndefined()
  })

  it('asks first, starting on Cancel, and Cancel keeps you on the team', async () => {
    const w = await mountTeam(
      'member',
      roster,
      [],
      leaving(() => json(204, null)),
      flags,
    )
    expect(w.text()).toContain('Leave this team')
    byText('Leave team')!.click()
    await flushPromises()
    expect(sheet().getAttribute('role')).toBe('alertdialog')
    expect(sheet().querySelector('#tm-sheet-title')!.textContent).toBe('Leave Test Team?')
    expect(sheet().querySelector('#tm-sheet-desc')!.textContent).toContain(
      "An invite link can't bring you back.",
    )
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel')
    byText('Cancel', sheet())!.click()
    await flushPromises()
    expect(w.calls()).not.toContain('DELETE /me')
  })

  it('leaves, clears the team caches, and lands on your other team with a notice', async () => {
    const cleared = vi.fn()
    onClearTeamState(cleared)
    const w = await mountTeam(
      'member',
      roster,
      [],
      leaving(() => json(204, null)),
      flags,
    )
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(TEST_TEAM_ID)
    byText('Leave team')!.click()
    await flushPromises()
    byText('Leave team', sheet())!.click()
    await vi.waitFor(() => expect(w.router.currentRoute.value.params.teamId).toBe(OTHER))
    await flushPromises()

    expect(w.calls()).toContain('DELETE /me')
    expect(cleared).toHaveBeenCalled()
    expect(w.router.currentRoute.value.name).toBe('logger')
    expect(localStorage.getItem(LAST_TEAM_KEY)).toBe(OTHER)
    expect(document.body.textContent).toContain('You left Test Team')
    expect(useSession().status.value).toBe('ready') // still signed in
  })

  it('lands on the no-team page when it was your only team', async () => {
    const w = await mountTeam(
      'member',
      roster,
      [],
      leaving(() => json(204, null), []),
      flags,
    )
    byText('Leave team')!.click()
    await flushPromises()
    byText('Leave team', sheet())!.click()
    await vi.waitFor(() => expect(w.router.currentRoute.value.name).toBe('access-required'))
    await flushPromises()

    expect(localStorage.getItem(LAST_TEAM_KEY)).toBeNull()
    expect(useSession().bootstrap.value).toBeNull()
    expect(leftTeam.value).toBeNull()
    expect(document.body.textContent).toContain("You're not on a team yet")
  })

  it('keeps the sheet open with fixed text when leaving fails', async () => {
    const w = await mountTeam(
      'member',
      roster,
      [],
      leaving(() => json(500, { error: { code: 'internal', message: 'boom', requestId: 'r' } })),
      flags,
    )
    byText('Leave team')!.click()
    await flushPromises()
    byText('Leave team', sheet())!.click()
    await flushPromises()
    expect(sheet().hasAttribute('open')).toBe(true)
    expect(sheet().textContent).toContain(RETRY_TEXT)
    expect(sheet().textContent).not.toContain('boom')
    expect(w.router.currentRoute.value.name).toBe('team')
    expect(useSession().status.value).toBe('ready')
    expect(leftTeam.value).toBeNull()
  })

  it('drops the notice when the landing after leaving fails', async () => {
    const w = await mountTeam(
      'member',
      roster,
      [],
      (method, path) =>
        method === 'DELETE' && path === '/me'
          ? json(204, null)
          : path === '/teams'
            ? json(500, { error: { code: 'internal', message: 'x', requestId: 'r' } })
            : undefined,
      flags,
    )
    byText('Leave team')!.click()
    await flushPromises()
    byText('Leave team', sheet())!.click()
    await vi.waitFor(() => expect(useSession().status.value).toBe('failed'))
    await flushPromises()
    expect(w.router.currentRoute.value.path).toBe('/')
    expect(leftTeam.value).toBeNull()
  })

  it('warns the last member that the team will be deleted', async () => {
    await mountTeam(
      'admin',
      [self('admin')],
      [],
      leaving(() => json(204, null)),
      flags,
    )
    byText('Leave team')!.click()
    await flushPromises()
    expect(sheet().textContent).toContain(
      "You're the last member. Test Team and all its matches and decks will be deleted in 30 days, and nobody can rejoin it.",
    )
    expect(byText('Leave and delete team', sheet())).toBeDefined()
  })

  it('tells the only admin to promote someone, with no Leave button', async () => {
    await mountTeam('admin', [self('admin'), member(1)], [], leaving(lastAdmin), flags)
    expect(byText('Leave team')).toBeUndefined()
    expect(document.body.textContent).toContain("You're the only admin")
    byText('Manage members')!.click()
    expect(document.activeElement?.id).toBe('tm-members')
  })

  it('shows the only-admin message on a last_admin refusal and stays on the page', async () => {
    const w = await mountTeam(
      'admin',
      [self('admin'), member(1, { role: 'admin' })],
      [],
      leaving(lastAdmin),
      flags,
    )
    byText('Leave team')!.click()
    await flushPromises()
    byText('Leave team', sheet())!.click()
    await flushPromises()

    expect(sheet().hasAttribute('open')).toBe(true)
    expect(sheet().textContent).toContain("You're the only admin")
    expect(sheet().textContent).toContain('Make another member an admin before you leave')
    expect(byText('Leave team', sheet())).toBeUndefined()
    expect(w.router.currentRoute.value.name).toBe('team')
    expect(useSession().status.value).toBe('ready')
    expect(w.calls().filter((c) => c === 'GET /members')).toHaveLength(2) // reloaded
  })
})

describe('team page: a change the server never answers (#565)', () => {
  afterEach(() => vi.restoreAllMocks())

  const changes: [name: string, call: string, opener: () => HTMLButtonElement, confirm: string][] =
    [
      ['create a link', 'POST /invites', () => byText('Create invite link')!, 'Create link'],
      ['revoke a link', `DELETE /invites/${uid(9)}`, () => byText('Revoke')!, 'Revoke link'],
      [
        'change a role',
        `PATCH /members/${uid(1)}`,
        () => byLabel('Change role for Player 1')!,
        'Save role',
      ],
      [
        'remove a member',
        `PATCH /members/${uid(1)}`,
        () => byLabel('Remove Player 1 from the team')!,
        'Remove from team',
      ],
      ['leave', 'DELETE /me', () => byText('Leave team')!, 'Leave team'],
    ]

  it.each(changes)('%s: times out, then can be retried or closed', async (_, call, opener, ok) => {
    const w = await mountTeam(
      'admin',
      [self('admin'), member(1, { role: 'admin' })],
      [invite()],
      undefined,
      { multiTeam: true },
    )
    const timeouts = new Map<AbortSignal, { ms: number; expire: () => void }>()
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      const reason = new DOMException('The operation timed out.', 'TimeoutError')
      timeouts.set(controller.signal, { ms, expire: () => controller.abort(reason) })
      return controller.signal
    })
    // Reads still answer; the change never does.
    const read = w.fetch.getMockImplementation()!
    let limit: { ms: number; expire: () => void } | undefined
    w.fetch.mockImplementation((url, init) => {
      if ((init?.method ?? 'GET') === 'GET') return read(url, init)
      limit = init?.signal ? timeouts.get(init.signal) : undefined
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    })
    const count = (wanted: string) => w.calls().filter((c) => c === wanted).length
    const listLoads = count('GET /invites')

    opener().click()
    await flushPromises()
    if (ok === 'Save role') {
      sheet().querySelector<HTMLElement>('#tm-role-member')!.click()
      await flushPromises()
    }
    // The second round is the retry.
    for (const round of [1, 2]) {
      byText(ok, sheet())!.click()
      await flushPromises()
      expect(count(call)).toBe(round)
      expect(sheet().querySelector('[aria-busy]')).not.toBeNull()
      expect(limit?.ms).toBe(SAVE_TIMEOUT_MS)

      limit!.expire()
      await flushPromises()
      expect(sheet().textContent).toContain("Couldn't save the change")
      expect(sheet().textContent).toContain(CONNECTION_TEXT)
      expect(sheet().querySelector('[aria-busy]')).toBeNull()
      // The server may have made the change anyway, so the lists behind the sheet refresh.
      if (ok !== 'Leave team') expect(count('GET /invites')).toBe(listLoads + round)
    }
    const close =
      byText('Cancel', sheet()) ?? sheet().querySelector<HTMLElement>('[aria-label="Close"]')!
    close.click()
    await flushPromises()
    expect(sheet().hasAttribute('open')).toBe(false)
  })
})

describe('team page: a change that saved but whose answer was lost (#567)', () => {
  /** An admin's page whose next PATCH to Player 1 loses its answer, having saved `saved`. */
  async function mountLosing(before: Partial<Member>, saved: Partial<Member>) {
    const roster = [self('admin'), member(1, before)]
    let lose = true
    const w = await mountTeam('admin', roster, [], (method, _path, body) => {
      if (method !== 'PATCH') return undefined
      roster[1] = { ...roster[1]!, ...(lose ? saved : (body as Partial<Member>)) }
      if (!lose) return json(200, roster[1])
      lose = false
      throw new TypeError('Failed to fetch')
    })
    return w
  }
  const patches = (w: Awaited<ReturnType<typeof mountLosing>>) =>
    w.fetch.mock.calls.filter(([, i]) => i?.method === 'PATCH').map(([, i]) => String(i!.body))
  const pick = async (role: Member['role']) => {
    sheet().querySelector<HTMLElement>(`#tm-role-${role}`)!.click()
    await flushPromises()
    byText('Save role', sheet())!.click()
    await flushPromises()
  }

  it('sends the original role when it is chosen again', async () => {
    const w = await mountLosing({ role: 'admin' }, { role: 'member' })
    byLabel('Change role for Player 1')!.click()
    await flushPromises()
    await pick('member')
    expect(sheet().textContent).toContain("Couldn't save the change")

    await pick('admin')
    expect(patches(w)).toEqual(['{"role":"member"}', '{"role":"admin"}'])
    expect(sheet().hasAttribute('open')).toBe(false)
  })

  it('sends the role the outdated list shows, after the refresh failed too', async () => {
    const w = await mountLosing({ role: 'admin' }, { role: 'member' })
    const answer = w.fetch.getMockImplementation()!
    byLabel('Change role for Player 1')!.click()
    await flushPromises()
    w.fetch.mockImplementation(async (url, init) => {
      if (!init?.method || init.method === 'GET') throw new TypeError('Failed to fetch')
      return answer(url, init)
    })
    await pick('member')
    sheet().querySelector<HTMLElement>('[aria-label="Close"]')!.click()
    await flushPromises()

    w.fetch.mockImplementation(answer)
    byLabel('Change role for Player 1')!.click()
    await flushPromises()
    await pick('admin')
    expect(patches(w)).toEqual(['{"role":"member"}', '{"role":"admin"}'])
  })

  it('drops the restore failure once the list shows the member as active', async () => {
    const removed = { status: 'removed', removedAt: '2026-12-01T00:00:00.000Z' } as const
    await mountLosing(removed, { status: 'active', removedAt: null })
    const button = byLabel('Restore access for Player 1')!
    button.focus()
    button.click()
    await flushPromises()
    expect(byLabel('Change role for Player 1')).toBeTruthy()
    expect(document.body.textContent).not.toContain("Couldn't restore access")
    expect(document.activeElement?.id).toBe('tm-members')
  })

  it('leaves focus on another control when the list shows the member as active', async () => {
    const removed = { status: 'removed', removedAt: '2026-12-01T00:00:00.000Z' } as const
    await mountLosing(removed, { status: 'active', removedAt: null })
    byLabel('Restore access for Player 1')!.click()
    const other = byText('Create invite link')!
    other.focus()
    await flushPromises()
    expect(byLabel('Change role for Player 1')).toBeTruthy()
    expect(document.activeElement).toBe(other)
  })

  it('keeps the restore failure while the member is still removed', async () => {
    const removed = { status: 'removed', removedAt: '2026-12-01T00:00:00.000Z' } as const
    await mountLosing(removed, {})
    byLabel('Restore access for Player 1')!.click()
    await flushPromises()
    expect(byLabel('Restore access for Player 1')).toBeTruthy()
    expect(document.body.textContent).toContain("Couldn't restore access")
  })
})
