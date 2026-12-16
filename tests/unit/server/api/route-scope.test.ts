import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * Every API route outside `teams/[teamId]/` serves no team data (MULTI_TEAM §7, #468). A new
 * unscoped route must be added here on purpose; a team-scoped one belongs under `teams/[teamId]/`.
 */
const UNSCOPED_ROUTES = [
  // shortcut: still called by the access-required page; removed once the SPA moves off it (#468).
  'access.get.ts',
  'cron/purge-expired.get.ts',
  'health.get.ts',
  'health/db.get.ts',
  'invites/preview.post.ts',
  'join.post.ts',
  'sign-in-error.get.ts',
  'teams.get.ts',
  'teams.post.ts',
  'test-flag.get.ts',
]

describe('server/api/v1', () => {
  it('has no team-scoped route outside teams/[teamId]/', () => {
    const files = readdirSync('server/api/v1', { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => `${f.parentPath}/${f.name}`.replace(/^server\/api\/v1\//, ''))
      .filter((path) => !path.startsWith('teams/[teamId]/'))
    expect(files.sort()).toEqual(UNSCOPED_ROUTES)
  })
})
