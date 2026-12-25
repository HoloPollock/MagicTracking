// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { authClient } from '../../../src/lib/auth'
import { bootstrapFixture, readySession, TEAM_API, TEAM_ROUTE, teamRoute } from './session-fixture'
import { createAppRouter } from '../../../src/router'
import { buildMatch } from '../../builders/matches'
import { buildTeam, buildTeams } from '../../builders/teams'

// Still a member: only the capability may open Archetypes, never the role name (PRODUCT_DESIGN §4).
const admin = {
  capabilities: { canInvite: false, canManageMembers: false, canManageArchetypes: true },
}

async function mountAt(
  path: string,
  options: {
    attachTo?: Element
    session?: Parameters<typeof readySession>[0]
    answer?: (url: string) => Response | undefined
  } = {},
) {
  await readySession(options.session)
  // Some pages call the API on mount (access check, invite preview); keep every test offline.
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => options.answer?.(url) ?? new Response(null, { status: 503 })),
  )
  const router = createAppRouter(createMemoryHistory())
  await router.push(router.resolve(path).meta.bare ? path : teamRoute(path))
  await router.isReady()
  const wrapper = mount(App, {
    global: { plugins: [router] },
    ...(options.attachTo && { attachTo: options.attachTo }),
  })
  return Object.assign(wrapper, { router })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('app navigation shell', () => {
  it('shows the bootstrap team name under the brand in the sidebar', async () => {
    const wrapper = await mountAt('/', { session: { team: { name: 'Team Thursday' } } })
    const brand = wrapper.get('.sidebar__brand')
    // The hidden separator keeps the two names apart for screen readers.
    expect(brand.element.textContent?.trim()).toBe('MagicTracking / Team Thursday')
    expect(brand.get('.sidebar__team').attributes('title')).toBe('Team Thursday')
  })

  it('shares its team list with the logger, whose saved message then names the team', async () => {
    const match = buildMatch()
    const { viewer } = bootstrapFixture
    const wrapper = await mountAt('/', {
      session: {
        team: { name: 'Team Thursday' },
        rememberedDeckId: match.deck.id,
        decks: [
          {
            ...match.deck,
            format: match.format,
            archetype: match.ownArchetype,
            owner: { membershipId: viewer.membershipId, displayName: viewer.displayName },
            archivedAt: null,
            hasMatches: true,
            version: 1,
          },
        ],
      },
      answer: (url) => {
        if (url === '/api/v1/teams') {
          const teams = [buildTeam({ name: 'Team Thursday' }), buildTeam({ teamId: 'other' })]
          return Response.json(buildTeams({ teams }))
        }
        return url === `${TEAM_API}/matches` ? Response.json(match, { status: 201 }) : undefined
      },
    })
    await flushPromises()
    const button = (name: string) =>
      wrapper.findAll('form button').find((b) => b.text().startsWith(name))!
    await button("Don't know?").trigger('click')
    for (const result of ['Win', 'Loss', 'Win']) await button(result).trigger('click')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('form > [role="status"] .mt-alert__title').text()).toBe(
      'Saved to Team Thursday: Win 2–1 vs Unknown archetype',
    )
  })

  it('shows Log, Results, and Decks in both navs', async () => {
    const wrapper = await mountAt('/')
    const navs = wrapper.findAll('nav[aria-label="Main"]')
    expect(navs).toHaveLength(2)
    for (const nav of navs) {
      const labels = nav.findAll('a').map((a) => a.text())
      expect(labels.slice(0, 3)).toEqual(['Log', 'Results', 'Decks'])
    }
  })

  it('marks only the current destination with aria-current', async () => {
    const wrapper = await mountAt('/results')
    const current = wrapper.findAll('a[aria-current="page"]').map((a) => a.text())
    expect(current).toEqual(['Results', 'Results'])
  })

  it('shows Archetypes only to someone who can manage them, in both navs', async () => {
    const member = await mountAt('/')
    expect(member.find(`.sidebar a[href="${TEAM_ROUTE}/admin/archetypes"]`).exists()).toBe(false)
    await member.get('button[aria-controls="more-menu"]').trigger('click')
    expect(
      member
        .get('#more-menu')
        .findAll('a')
        .map((a) => a.text()),
    ).toEqual(['Team'])

    const owner = await mountAt('/', { session: admin })
    expect(owner.find(`.sidebar a[href="${TEAM_ROUTE}/admin/archetypes"]`).exists()).toBe(true)
  })

  it.each([true, false])(
    'with seasons %s, lists Seasons between Team and Archetypes in both navs only when on',
    async (seasons) => {
      const wrapper = await mountAt('/', { session: { ...admin, flags: { seasons } } })
      const entry = seasons ? ['Seasons'] : []
      const labels = (nav: string) =>
        wrapper
          .get(nav)
          .findAll('a')
          .map((a) => a.text())
      expect(labels('.sidebar').slice(3)).toEqual(['Members', ...entry, 'Archetypes'])
      await wrapper.get('button[aria-controls="more-menu"]').trigger('click')
      expect(labels('#more-menu')).toEqual(['Team', ...entry, 'Archetypes'])
    },
  )

  it('shows the "Your name" entry at the foot of the sidebar, then Sign out', async () => {
    const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
    const wrapper = await mountAt('/')
    const [entry, signOutButton] = wrapper.get('.sidebar__footer').findAll('button')
    expect(entry!.text()).toBe(`Your name${bootstrapFixture.viewer.displayName}`)
    expect(entry!.attributes('aria-haspopup')).toBe('dialog')
    await signOutButton!.trigger('click')
    await flushPromises()
    expect(signOut).toHaveBeenCalledOnce()
    expect(wrapper.router.currentRoute.value.name).toBe('login')
  })

  it.each([
    ['member', undefined],
    ['admin', admin],
  ])(
    'offers Sign out at the end of More for a %s, using the shared sign-out',
    async (_, session) => {
      const signOut = vi.spyOn(authClient, 'signOut').mockResolvedValue()
      const wrapper = await mountAt('/', { session })
      await wrapper.get('button[aria-controls="more-menu"]').trigger('click')
      // "Your name" sits in the account group, and Sign out is the menu's last control.
      const entry = wrapper.get('#more-menu .more-menu__account button')
      expect(entry.text()).toBe(`Your name${bootstrapFixture.viewer.displayName}`)
      const controls = wrapper.get('#more-menu').findAll('a, button')
      expect(controls.at(-1)!.text()).toBe('Sign out')
      expect(controls.at(-1)!.element.tagName).toBe('BUTTON')
      await controls.at(-1)!.trigger('click')
      await flushPromises()
      expect(signOut).toHaveBeenCalledOnce()
      expect(wrapper.router.currentRoute.value.name).toBe('login')
    },
  )

  it('reaches Team and Archetypes through More on mobile', async () => {
    const wrapper = await mountAt('/', { session: admin })
    const more = wrapper.get('button[aria-controls="more-menu"]')
    expect(more.attributes('aria-expanded')).toBe('false')
    await more.trigger('click')
    expect(more.attributes('aria-expanded')).toBe('true')
    expect(
      wrapper
        .get('#more-menu')
        .findAll('a')
        .map((a) => a.text()),
    ).toEqual(['Team', 'Archetypes'])
  })

  it('closes More with Escape and returns focus to the button', async () => {
    const wrapper = await mountAt('/', { attachTo: document.body })
    const more = wrapper.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    await wrapper.get('#more-menu a').trigger('keydown', { key: 'Escape' })
    expect(more.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('#more-menu').exists()).toBe(false)
    expect(document.activeElement).toBe(more.element)
    wrapper.unmount()
  })

  it('closes More on a click outside it, but not inside it', async () => {
    const wrapper = await mountAt('/', { attachTo: document.body })
    const more = wrapper.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    wrapper
      .get('#more-menu')
      .element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(more.attributes('aria-expanded')).toBe('true')
    wrapper.get('main').element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(more.attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it.each(['/team', '/admin/archetypes'])('tells screen readers More holds %s', async (path) => {
    const wrapper = await mountAt(path)
    const more = wrapper.get('button[aria-controls="more-menu"]')
    expect(more.text()).toBe('More (current page)')
  })

  it('shows plain More on a primary destination', async () => {
    const onResults = await mountAt('/results')
    expect(onResults.get('button[aria-controls="more-menu"]').text()).toBe('More')
  })

  it('closes More when a link in it is chosen, even for the current page', async () => {
    const wrapper = await mountAt('/team')
    const more = wrapper.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    await wrapper.get('#more-menu a').trigger('click')
    expect(more.attributes('aria-expanded')).toBe('false')
  })

  it('keeps More open while focus moves inside it', async () => {
    const wrapper = await mountAt('/', { attachTo: document.body })
    const more = wrapper.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    await more.trigger('focusout', { relatedTarget: wrapper.get('#more-menu a').element })
    expect(more.attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('closes More when focus leaves it', async () => {
    const wrapper = await mountAt('/', { attachTo: document.body })
    const more = wrapper.get('button[aria-controls="more-menu"]')
    await more.trigger('click')
    await wrapper
      .get('#more-menu a')
      .trigger('focusout', { relatedTarget: wrapper.get('main').element })
    expect(more.attributes('aria-expanded')).toBe('false')
    wrapper.unmount()
  })

  it.each(['/login', '/join#abc', '/access-required'])(
    'renders %s without navigation',
    async (path) => {
      const wrapper = await mountAt(path)
      await flushPromises()
      expect(wrapper.find('nav').exists()).toBe(false)
      expect(wrapper.find('main#main').exists()).toBe(true)
    },
  )
})
