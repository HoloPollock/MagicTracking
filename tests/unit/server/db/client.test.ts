import { afterEach, describe, expect, it, vi } from 'vitest'

const Pool = vi.fn()
vi.mock('pg', () => ({ default: { Pool } }))
vi.mock('drizzle-orm/node-postgres', () => ({ drizzle: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  Pool.mockClear()
})

describe('db client pool', () => {
  it('connects with sslmode=verify-full when DATABASE_URL asks for require', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://app:pw@db.example.test/magic?sslmode=require')
    await import('../../../../server/db/client')
    expect(Pool).toHaveBeenCalledOnce()
    expect(Pool.mock.calls[0]![0]).toMatchObject({
      connectionString: 'postgresql://app:pw@db.example.test/magic?sslmode=verify-full',
    })
  })
})
