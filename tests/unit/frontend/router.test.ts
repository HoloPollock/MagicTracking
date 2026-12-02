// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import App from '../../../src/App.vue'
import { createAppRouter, routes } from '../../../src/router'

const expected: Array<[path: string, name: string]> = [
  ['/', 'logger'],
  ['/login', 'login'],
  ['/join/abc123', 'join'],
  ['/access-required', 'access-required'],
  ['/results', 'results'],
  ['/matches/42', 'match'],
  ['/decks', 'decks'],
  ['/team', 'team'],
  ['/admin/archetypes', 'admin-archetypes'],
]

async function mountAt(path: string) {
  const router = createAppRouter(createMemoryHistory())
  await router.push(path)
  await router.isReady()
  // Lazy routes resolve their component during navigation, so the view is ready here.
  return mount(App, { global: { plugins: [router] } })
}

describe('app router', () => {
  it.each(expected)('resolves %s to the %s route', (path, name) => {
    const router = createAppRouter(createMemoryHistory())
    expect(router.resolve(path).name).toBe(name)
  })

  it('resolves unknown paths to not-found', () => {
    const router = createAppRouter(createMemoryHistory())
    expect(router.resolve('/no/such/page').name).toBe('not-found')
  })

  it('defines exactly the P0 routes plus not-found', () => {
    expect(routes.map((r) => r.name)).toEqual([...expected.map(([, n]) => n), 'not-found'])
  })

  it('loads only the logger and login statically', () => {
    // Static SFC imports are component objects; lazy routes are loader functions.
    const lazy = routes.filter((r) => typeof r.component === 'function')
    expect(lazy.map((r) => r.name).sort()).toEqual(
      [
        'access-required',
        'admin-archetypes',
        'decks',
        'join',
        'match',
        'not-found',
        'results',
        'team',
      ].sort(),
    )
  })

  it('renders the Decks heading at /decks', async () => {
    const wrapper = await mountAt('/decks')
    expect(wrapper.get('h1').text()).toBe('Decks')
  })

  it.each([
    ['/join/secret-token-xyz', 'secret-token-xyz'],
    ['/matches/match-id-987', 'match-id-987'],
  ])('does not render the raw route param at %s', async (path, param) => {
    const wrapper = await mountAt(path)
    expect(wrapper.text()).not.toContain(param)
  })
})
