import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'

// Builds the app once and runs the real production server (`.output/`) on a free local port.
let server: ChildProcess
let base: string

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject()))
    })
  })
}

beforeAll(async () => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { stdio: 'ignore' })
  const port = await freePort()
  base = `http://127.0.0.1:${port}`
  server = spawn(process.execPath, ['.output/server/index.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      // Auth needs a database and its keys; test values are generated per run, never committed.
      DATABASE_URL: inject('databaseUrl'),
      BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
      BETTER_AUTH_URL: base,
      AUTH_EMAIL_HMAC_KEY: randomBytes(32).toString('hex'),
      AUTH_TEST_MODE: '1',
      NODE_ENV: 'test',
    },
    stdio: 'ignore',
  })
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`${base}/api/v1/health`).then(
        () => true,
        () => false,
      )
    )
      return
    await new Promise((r) => setTimeout(r, 50))
  }
  throw new Error('built server did not start')
}, 60_000)

afterAll(() => {
  server?.kill()
})

describe('built server', () => {
  it('has no root api/ folder, which Vercel would build as separate functions (#62)', () => {
    expect(existsSync('api')).toBe(false)
  })

  it('GET /api/v1/health returns 200 JSON with a request ID header', async () => {
    const res = await fetch(`${base}/api/v1/health`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^application\/json/)
    expect(res.headers.get('x-request-id')).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ status: 'ok' })
  })

  it.each(['/api/v1/does-not-exist', '/api/auth/nope/deep'])(
    'GET %s returns a JSON 404 in the error format, even when HTML is accepted',
    async (path) => {
      const res = await fetch(base + path, { headers: { accept: 'text/html' } })
      expect(res.status).toBe(404)
      expect(res.headers.get('content-type')).toMatch(/^application\/json/)
      const requestId = res.headers.get('x-request-id')
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(await res.json()).toEqual({
        error: { code: 'not_found', message: 'No such API route', requestId },
      })
    },
  )

  it('refreshing a nested SPA route returns the app shell', async () => {
    const res = await fetch(`${base}/matches/abc`, { headers: { accept: 'text/html' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/html/)
    expect(await res.text()).toContain('<div id="app">')
  })
})
