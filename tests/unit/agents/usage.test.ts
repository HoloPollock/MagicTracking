import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'usage-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const usage = (...events: object[]) => {
  const lines = events.map((event) => JSON.stringify(event)).join('\n')
  writeFileSync(join(dir, 'events'), lines)
  writeFileSync(join(dir, 'claude'), `#!/usr/bin/env bash\ncat "${dir}/events"\n`, { mode: 0o755 })
  const result = spawnSync('bash', [resolve('scripts/agents/usage.sh')], {
    encoding: 'utf8',
    timeout: 4_000,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` },
  })
  return result.stdout.trim()
}
const windows = (unifiedWindows: object) => ({
  type: 'rate_limit_event',
  rate_limit_info: { unifiedWindows },
})
const fiveHour = { utilization: 0.42, resetsAt: 1798869600 }

describe('usage.sh', () => {
  it('prints both windows', () => {
    expect(usage(windows({ five_hour: fiveHour, seven_day: { utilization: 0.1 } }))).toBe(
      '5h=0.42 7d=0.1 resets=2027-01-02T06:00:00Z',
    )
  })

  it('still reports the weekly limit when no 5-hour window is open', () => {
    expect(usage(windows({ seven_day: { utilization: 0.95 } }))).toBe('5h=0 7d=0.95 resets=none')
  })

  it('prints unknown rather than a made-up weekly number', () => {
    expect(usage(windows({ five_hour: fiveHour }))).toBe('unknown')
  })

  it('prints unknown when the reply carries no usage', () => {
    expect(usage({ type: 'result' })).toBe('unknown')
  })
})
