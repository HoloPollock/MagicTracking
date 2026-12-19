// @vitest-environment happy-dom
import { mount, RouterLinkStub } from '@vue/test-utils'
import { expect, it } from 'vitest'
import PrivacyPage from '../../../src/pages/PrivacyPage.vue'

it('says Vercel keeps request logs for up to 30 days, not 1 day (#522)', () => {
  const wrapper = mount(PrivacyPage, { global: { stubs: { RouterLink: RouterLinkStub } } })

  const logs = wrapper.findAll('li').filter((li) => li.text().startsWith('Technical logs:'))
  expect(logs).toHaveLength(1)
  expect(logs[0]!.text()).toContain('for fixing problems, for up to 30 days.')
  expect(wrapper.text()).not.toContain('1 day')
})
