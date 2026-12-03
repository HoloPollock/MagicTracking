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

  it('GET /api/v1/health/db reports the latest migration, privately, with no other data', async () => {
    const res = await fetch(`${base}/api/v1/health/db`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const body = (await res.json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['migration', 'status'])
    expect(body.status).toBe('ok')
    expect(body.migration).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{64}$/),
      createdAt: expect.any(String),
    })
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

  it('test-mode sign-in sets an HttpOnly, SameSite session cookie that resolves the user', async () => {
    const res = await fetch(`${base}/api/auth/test-sign-in`, { method: 'POST' })
    expect(res.status).toBe(200)
    const { userId } = (await res.json()) as { userId: string }
    const cookies = res.headers.getSetCookie()
    const session = cookies.find((c) => c.includes('session_token='))
    expect(session).toMatch(/HttpOnly/)
    expect(session).toMatch(/SameSite=Lax/)
    // The test server runs on plain-http 127.0.0.1, the one place Secure may be off.
    expect(session).not.toMatch(/Secure/)
    const expires = /Expires=([^;]+)/.exec(session ?? '')?.[1]
    expect(Date.parse(expires ?? '')).toBeGreaterThan(Date.now())
    const cookie = cookies.map((c) => c.split(';')[0]).join('; ')
    const me = await fetch(`${base}/api/auth/get-session`, { headers: { cookie } })
    expect(((await me.json()) as { user?: { id: string } }).user?.id).toBe(userId)
    const anonymous = await fetch(`${base}/api/auth/get-session`)
    expect(await anonymous.json()).toBeNull()
  })

  it.each(['/api/auth/update-user', '/api/auth/link-social', '/api/auth/sign-up/email'])(
    'Better Auth routes the app does not use are a JSON 404: %s',
    async (path) => {
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Real Name' }),
      })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('not_found')
    },
  )

  it('refreshing a nested SPA route returns the app shell', async () => {
    const res = await fetch(`${base}/matches/abc`, { headers: { accept: 'text/html' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toMatch(/^text\/html/)
    expect(await res.text()).toContain('<div id="app">')
  })
})
