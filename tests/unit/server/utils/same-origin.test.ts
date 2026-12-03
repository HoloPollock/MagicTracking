import { describe, expect, it } from 'vitest'
import { isSameOriginRequest } from '../../../../server/utils/same-origin'

const app = 'https://magic.example.test'
const h = (headers: Record<string, string>) => new Headers(headers)

describe('isSameOriginRequest', () => {
  it('accepts the app origin, from Origin or a same-origin fetch', () => {
    expect(isSameOriginRequest(h({ origin: app }), app)).toBe(true)
    expect(isSameOriginRequest(h({ origin: app }), `${app}/some/path`)).toBe(true)
    expect(isSameOriginRequest(h({ 'sec-fetch-site': 'same-origin' }), app)).toBe(true)
  })

  it.each([
    ['a foreign origin', { origin: 'https://evil.example' }],
    ['another scheme', { origin: 'http://magic.example.test' }],
    ['another port', { origin: 'https://magic.example.test:8443' }],
    ['a null origin (sandboxed frame)', { origin: 'null' }],
    [
      'a foreign origin even when Sec-Fetch-Site claims same-origin',
      { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
    ],
    ['a cross-site fetch without Origin', { 'sec-fetch-site': 'cross-site' }],
    ['a same-site (other subdomain) fetch', { 'sec-fetch-site': 'same-site' }],
    ['no Origin and no Sec-Fetch-Site', {}],
  ])('refuses %s', (_, headers) => {
    expect(isSameOriginRequest(h(headers), app)).toBe(false)
  })

  it('fails closed without a valid app URL', () => {
    expect(isSameOriginRequest(h({ origin: app }), undefined)).toBe(false)
    expect(isSameOriginRequest(h({ origin: app }), 'not a url')).toBe(false)
  })
})
