// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import NotFoundPage from '../../../src/pages/NotFoundPage.vue'

it('names the problem and links back to logging', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'logger', component: {} },
      { path: '/:p(.*)*', component: NotFoundPage },
    ],
  })
  await router.push('/no/such/page')
  const wrapper = mount(NotFoundPage, { global: { plugins: [router] } })

  expect(wrapper.get('h1').text()).toBe('Page not found')
  expect(wrapper.text()).toContain('Check the address, or go back to logging.')
  const link = wrapper.get('a')
  expect(link.text()).toBe('Log a match')
  expect(link.attributes('href')).toBe('/')
})
