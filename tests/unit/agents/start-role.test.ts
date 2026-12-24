import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = resolve('scripts/agents/start-role.sh')
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'start-role-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d+Z$/, 'Z')

const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    timeout: 4_000,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}`, ...env },
  })

const issue = (labels: string[], extra: object = {}) => ({
  number: 7,
  state: 'open',
  labels: labels.map((name) => ({ name })),
  updated_at: '2026-01-01T00:00:00Z',
  ...extra,
})

describe('route', () => {
  const route = (event: object) => {
    writeFileSync(join(dir, 'event.json'), JSON.stringify(event))
    const result = run(['route'], { GITHUB_EVENT_PATH: join(dir, 'event.json') })
    expect(result.stderr).toBe('')
    return Object.fromEntries(
      result.stdout
        .trim()
        .split('\n')
        .map((line) => line.split(/=(.*)/s).slice(0, 2) as [string, string]),
    )
  }
  const labeled = (label: string, labels: string[]) => ({
    action: 'labeled',
    label: { name: label },
    issue: issue(labels),
  })

  it.each([
    ['ready ticket', 'status:ready', ['lane:backend', 'status:ready'], 'backend'],
    ['lane label added after ready', 'lane:ops', ['status:ready', 'lane:ops'], 'ops'],
    [
      'ticket sent back',
      'status:changes-requested',
      ['lane:frontend', 'status:changes-requested'],
      'frontend',
    ],
    [
      'frontend ticket that needs a mockup',
      'status:needs-design',
      ['lane:frontend', 'status:needs-design'],
      'design',
    ],
    [
      'question for another role',
      'ask:ops',
      ['lane:backend', 'status:in-progress', 'ask:ops'],
      'ops',
    ],
    ['ready ticket with no lane yet', 'status:ready', ['status:ready'], ''],
    ['blocked ticket', 'status:blocked', ['lane:backend', 'status:blocked'], ''],
    ['ask label for a role that has no token', 'ask:qa', ['ask:qa'], ''],
    ['unknown lane', 'status:ready', ['lane:x$(id)', 'status:ready'], ''],
  ])('sends a %s to the right role', (_name, label, labels, role) => {
    expect(route(labeled(label, labels))).toMatchObject({ role, work: '7' })
  })

  it('checks the whole lane when a ticket closes, because that frees a review slot', () => {
    expect(route({ action: 'closed', issue: issue(['lane:frontend']) })).toMatchObject({
      role: 'frontend',
      work: 'queue',
    })
  })

  it('sends a failed release to Ops', () => {
    expect(
      route({ action: 'completed', workflow_run: { updated_at: '2026-01-01T00:00:00Z' } }),
    ).toEqual({
      role: 'ops',
      work: 'release',
      since: '2026-01-01T00:00:00Z',
    })
  })
})

describe('start', () => {
  type Handoff = { status: string; touched: string }
  const ended = (minutes: number): Handoff => ({ status: 'ended', touched: minutesAgo(minutes) })
  const running = (minutes: number): Handoff => ({
    status: `running since ${minutesAgo(minutes)}`,
    touched: minutesAgo(minutes),
  })
  const justStarted = (): Handoff => ({ status: 'running', touched: minutesAgo(-1) })

  /** The fake `sleep` moves on to the next handoff; the last one repeats. */
  const start = (options: {
    handoffs: Handoff[]
    ticket?: object
    queue?: object[]
    work?: string
    since?: string
    token?: string
    curlExit?: number
    boardExit?: number
  }) => {
    options.handoffs.forEach(({ status, touched }, i) => {
      writeFileSync(
        join(dir, `handoff-${String(i)}.json`),
        JSON.stringify([
          {
            title: 'Handoff: Dev Frontend',
            body: 'Status: running since now',
            updated_at: minutesAgo(0),
          },
          {
            title: 'Handoff: Dev Backend',
            body: `🤖 [Dev-BE]\nStatus: ${status}\n`,
            updated_at: touched,
          },
        ]),
      )
    })
    writeFileSync(
      join(dir, 'ticket.json'),
      JSON.stringify(options.ticket ?? issue(['lane:backend', 'status:ready'])),
    )
    writeFileSync(join(dir, 'queue.json'), JSON.stringify(options.queue ?? []))
    writeFileSync(join(dir, 'now'), '0')
    const stub = (name: string, body: string) => {
      writeFileSync(join(dir, name), `#!/usr/bin/env bash\ncd "${dir}"\n${body}\n`, { mode: 0o755 })
    }
    stub(
      'gh',
      `case "$2" in
        *labels=handoff*) cat "handoff-$(cat now).json" ;;
        */issues/7) cat ticket.json; exit ${String(options.boardExit ?? 0)} ;;
        *) cat queue.json ;;
      esac`,
    )
    stub('sleep', `n=$(($(cat now) + 1)); [ ! -e "handoff-$n.json" ] || echo "$n" > now`)
    stub('curl', `printf '%s\\n' "$@" >> fired; exit ${String(options.curlExit ?? 0)}`)

    const result = run(['start', 'backend', options.work ?? '7', options.since ?? minutesAgo(5)], {
      GITHUB_REPOSITORY: 'owner/repo',
      BACKEND_ROUTINE_TOKEN: options.token ?? 'test-token',
    })
    const fired = existsSync(join(dir, 'fired')) ? readFileSync(join(dir, 'fired'), 'utf8') : ''
    return { ...result, starts: fired.split('/fire\n').length - 1, fired }
  }

  it('starts an idle role once and names the ticket', () => {
    const result = start({ handoffs: [ended(90), justStarted()] })
    expect(result).toMatchObject({ status: 0, starts: 1 })
    expect(result.fired).toContain('{"text":"Ticket #7 is waiting for you. Handle it first."}')
  })

  it('starts nothing when a shift began after the event', () => {
    expect(start({ handoffs: [running(2)] })).toMatchObject({ status: 0, starts: 0 })
  })

  it('waits for a shift that began before the event, then starts if the ticket was missed', () => {
    const result = start({ handoffs: [running(20), running(20), ended(0), justStarted()] })
    expect(result).toMatchObject({ status: 0, starts: 1 })
    expect(result.stdout.match(/waiting for it to end/g)).toHaveLength(2)
  })

  it('starts nothing when the earlier shift took the ticket before it ended', () => {
    const ticket = issue(['lane:backend', 'status:in-review'])
    expect(start({ handoffs: [running(20), ended(0)], ticket })).toMatchObject({
      status: 0,
      starts: 0,
    })
  })

  it('starts again for a half-done ticket that its own role asked to continue', () => {
    const ticket = issue(['lane:backend', 'status:in-progress', 'ask:backend'])
    expect(start({ handoffs: [running(20), ended(0), justStarted()], ticket }).starts).toBe(1)
  })

  it('ignores a running note that is over an hour old', () => {
    expect(start({ handoffs: [running(61), justStarted()] }).starts).toBe(1)
  })

  it('starts nothing for a closed ticket', () => {
    const ticket = issue(['lane:backend', 'status:ready'], { state: 'closed' })
    expect(start({ handoffs: [ended(90)], ticket }).starts).toBe(0)
  })

  it.each([
    ['a ready ticket in the lane', [issue(['lane:backend', 'status:ready'])], 1],
    ['only another lane', [issue(['lane:frontend', 'status:ready'])], 0],
    ['only a pull request', [issue(['lane:backend', 'status:ready'], { pull_request: {} })], 0],
    ['nothing', [], 0],
  ])('after a close, with %s waiting, starts the role as needed', (_name, queue, starts) => {
    const result = start({ handoffs: [ended(90), justStarted()], work: 'queue', queue })
    expect(result).toMatchObject({ status: 0, starts })
  })

  it('gives up waiting without failing when the shift never reports in', () => {
    const result = start({ handoffs: [ended(90)] })
    expect(result).toMatchObject({ status: 0, starts: 1 })
    expect(result.stdout).toContain('::notice::')
  })

  it('fails when the routine refuses the start', () => {
    expect(start({ handoffs: [ended(90)], curlExit: 22 }).status).not.toBe(0)
  })

  it('fails instead of dropping the work when the board cannot be read', () => {
    expect(start({ handoffs: [ended(90)], boardExit: 1 })).toMatchObject({ status: 1, starts: 0 })
  })

  it('fails without calling the routine when the token is missing', () => {
    expect(start({ handoffs: [ended(90)], token: '' })).toMatchObject({ status: 1, starts: 0 })
  })

  it('refuses work that is not an issue number', () => {
    expect(start({ handoffs: [ended(90)], work: '7/../8' })).toMatchObject({ status: 1, starts: 0 })
  })
})
