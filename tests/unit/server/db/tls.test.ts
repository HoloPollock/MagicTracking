import { describe, expect, it } from 'vitest'
import { withVerifiedTls } from '../../../../server/db/tls'

const base = 'postgresql://app:secret@db.example.test:5432/magic'

describe('withVerifiedTls', () => {
  it.each(['require', 'prefer', 'verify-ca'])('pins sslmode=%s to verify-full', (mode) => {
    expect(withVerifiedTls(`${base}?sslmode=${mode}`)).toBe(`${base}?sslmode=verify-full`)
  })

  it.each([
    `${base}?sslmode=verify-full`,
    `${base}?sslmode=disable`,
    base,
    'postgres://localhost:5433/test',
  ])('leaves %s unchanged', (url) => {
    expect(withVerifiedTls(url)).toBe(url)
  })

  it('keeps the other query parameters and their order', () => {
    expect(
      withVerifiedTls(
        `${base}?channel_binding=require&sslmode=require&options=-c%20search_path%3Dapp`,
      ),
    ).toBe(`${base}?channel_binding=require&sslmode=verify-full&options=-c%20search_path%3Dapp`)
  })

  it('keeps a password with percent-escapes and does not touch a look-alike parameter', () => {
    const url =
      'postgresql://app:p%40ss%3Fw%26rd%25@db.example.test/magic?x_sslmode=require&sslmode=prefer'
    expect(withVerifiedTls(url)).toBe(
      'postgresql://app:p%40ss%3Fw%26rd%25@db.example.test/magic?x_sslmode=require&sslmode=verify-full',
    )
  })

  it('pins every sslmode when the parameter repeats, and keeps a fragment', () => {
    expect(withVerifiedTls(`${base}?sslmode=verify-full&sslmode=require#x`)).toBe(
      `${base}?sslmode=verify-full&sslmode=verify-full#x`,
    )
  })
})
