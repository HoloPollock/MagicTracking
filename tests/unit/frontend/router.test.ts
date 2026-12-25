// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import type { RouteRecordRaw } from 'vue-router'
import { readySession, teamRoute } from './session-fixture'
import { createAppRouter, routes } from '../../../src/router'

const teamPages: Array<[path: string, name: string]> = [
  ['/', 'logger'],
  ['/results', 'results'],
  ['/matches/42', 'match'],
  ['/decks', 'decks'],
  ['/team', 'team'],
  ['/admin/archetypes', 'admin-archetypes'],
]
const expected: Array<[path: string, name: string]> = [
  ...teamPages.map(([path, name]): [string, string] => [teamRoute(path), name]),
  [teamRoute('/seasons'), 'seasons'],
  ['/login', 'login'],
  ['/join', 'join'],
  ['/access-required', 'access-required'],
  ['/teams/new', 'create-team'],
  ['/privacy', 'privacy'],
]
const allRoutes = (list: RouteRecordRaw[]): RouteRecordRaw[] =>
  list.flatMap((r) => [r, ...allRoutes(r.children ?? [])])

async function mountAt(path: string) {
  await readySession()
  // Pages call the API on mount; keep every test offline.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 503 })),
  )
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  // Lazy routes resolve their component during navigation, so the view is ready here.
  const wrapper = mount(App, { global: { plugins: [router] } })
  // Let mount-time requests (e.g. /join's preview after its replace) hit the stub, not the real fetch.
  await flushPromises()
  return wrapper
}

afterEach(() => vi.unstubAllGlobals())
enableAutoUnmount(afterEach)

describe('app router', () => {
  it.each(expected)('resolves %s to the %s route', (path, name) => {
    const router = createAppRouter(createMemoryHistory())
    expect(router.resolve(path).name).toBe(name)
  })

  it.each([...teamPages.map(([path]) => path), '/log'])(
    'sends the old unprefixed path %s through the team landing',
    (path) => {
      const router = createAppRouter(createMemoryHistory())
      expect(router.resolve(path).meta.landing).toBe(true)
    },
  )

  it('resolves unknown paths to not-found, inside a team to its own not-found', () => {
    const router = createAppRouter(createMemoryHistory())
    expect(router.resolve('/no/such/page').name).toBe('not-found')
    expect(router.resolve(teamRoute('/no/such/page')).name).toBe('team-not-found')
  })

  it('defines exactly the expected routes plus the not-found pages', () => {
    // Unnamed entries are landing redirects and the old /join/<token> form.
    const named = allRoutes(routes).filter((r) => r.name)
    expect(named.map((r) => r.name).sort()).toEqual(
      [...expected.map(([, n]) => n), 'team-not-found', 'not-found'].sort(),
    )
  })

  it('loads only the logger and login statically', () => {
    // Static SFC imports are component objects; lazy routes are loader functions. The landing
    // entries render nothing: the guard always redirects them.
    const eager = allRoutes(routes).filter(
      (r) => r.component && typeof r.component !== 'function' && !r.meta?.landing,
    )
    expect(eager.map((r) => r.name)).toEqual(['logger', 'login'])
  })

  it('renders the Decks heading at /decks', async () => {
    const wrapper = await mountAt(teamRoute('/decks'))
    expect(wrapper.get('h1').text()).toBe('Decks')
  })

  it.each([
    ['/join/secret-token-xyz', 'secret-token-xyz'],
    ['/join#secret-token-xyz', 'secret-token-xyz'],
    [teamRoute('/matches/match-id-987'), 'match-id-987'],
  ])('does not render the raw route param at %s', async (path, param) => {
    const wrapper = await mountAt(path)
    expect(wrapper.text()).not.toContain(param)
  })
})
