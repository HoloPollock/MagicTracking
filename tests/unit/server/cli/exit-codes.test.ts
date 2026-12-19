import { describe, expect, it, vi } from 'vitest'
import { runCli } from './run-cli'

/*
 * The three operator CLIs run in workflow logs, so they print only their own text (#499): usage,
 * their own refusals, one fixed message for anything unexpected, or the success line. The
 * services are stubbed here; their behaviour is covered in tests/integration.
 */

const end = vi.fn()
vi.mock('../../../../server/db/client', () => ({ db: {}, pool: { end } }))

// vi.resetModules() in runCli re-creates these modules, so each handler reads the outcome here.
let outcome: () => unknown = () => undefined
const stub = () => Promise.resolve().then(() => outcome())
vi.mock('../../../../server/cli/first-admin', async (original) => ({
  ...(await original<typeof import('../../../../server/cli/first-admin')>()),
  bootstrapFirstAdmin: stub,
}))
vi.mock('../../../../server/cli/erase-member', async (original) => ({
  ...(await original<typeof import('../../../../server/cli/erase-member')>()),
  eraseMember: stub,
}))
vi.mock('../../../../server/cli/set-flag', async (original) => ({
  ...(await original<typeof import('../../../../server/cli/set-flag')>()),
  setFlag: stub,
  pruneFlags: stub,
}))

const NAME = 'Synthetic Sam Nakamura'
const ACCOUNT_ID = '109876543210987654321'
const ID = '0b0e7c1e-3f58-4c53-9d0c-2f6d3c1a9f10'
// What Drizzle's query error looks like: the SQL plus its parameters.
const dbError = () => {
  throw new Error(`Failed query: insert into "membership" … params: ${ACCOUNT_ID},${NAME}`)
}

const clis = [
  {
    name: 'first-admin',
    entry: () => import('../../../../server/cli/first-admin.run'),
    refused: () => import('../../../../server/cli/first-admin').then((m) => m.FirstAdminRefused),
    badArgs: ['github', ACCOUNT_ID, NAME, 'Team'],
    args: ['google', ACCOUNT_ID, NAME, 'Team'],
    result: { teamId: 't1', membershipId: 'm1' },
    success: 'Created team t1 with admin membership m1.',
    failure: 'Bootstrap failed; nothing was changed.',
  },
  {
    name: 'erase-member',
    entry: () => import('../../../../server/cli/erase-member.run'),
    refused: () => import('../../../../server/cli/erase-member').then((m) => m.EraseRefused),
    badArgs: [],
    args: [ID],
    result: { status: 'already_erased' },
    success: `Membership ${ID} was already erased. Nothing changed.`,
    failure: 'Erasure failed; nothing was changed.',
  },
  {
    name: 'set-flag',
    entry: () => import('../../../../server/cli/set-flag.run'),
    refused: () => import('../../../../server/cli/set-flag').then((m) => m.FlagRefused),
    badArgs: ['--bogus'],
    args: ['--prune'],
    result: 3,
    success: 'Deleted 3 row(s) for undeclared flags.',
    failure: 'Setting the flag failed; nothing was changed.',
  },
]

describe.each(clis)('$name CLI', (cli) => {
  it('prints usage and exits 2 on missing or invalid arguments, without connecting', async () => {
    end.mockClear()
    const { code, output } = await runCli(cli.entry, cli.badArgs)
    expect(code).toBe(2)
    expect(output).toMatch(/^Usage: /)
    expect(end).not.toHaveBeenCalled()
  })

  it('prints its own refusal and exits 1', async () => {
    outcome = async () => {
      throw new (await cli.refused())('Refusing: synthetic reason.')
    }
    expect(await runCli(cli.entry, cli.args)).toEqual({
      code: 1,
      output: 'Refusing: synthetic reason.',
    })
  })

  it('prints only the fixed message on an unexpected error, and exits 1', async () => {
    end.mockClear()
    outcome = dbError
    const { code, output } = await runCli(cli.entry, cli.args)
    expect(code).toBe(1)
    expect(output).toBe(cli.failure)
    expect(output).not.toContain(NAME)
    expect(output).not.toContain(ACCOUNT_ID)
    expect(end).toHaveBeenCalledOnce()
  })

  it('prints the result and exits 0 on success', async () => {
    outcome = () => cli.result
    expect(await runCli(cli.entry, cli.args)).toEqual({ code: 0, output: cli.success })
  })
})
