import { expect, test } from './fixtures'
import { signedInLogger } from './logger-stub'
import { buildFlags } from '../builders/bootstrap'

// No element sits behind `example` (#284 ships no flagged UI), so this asserts through the fixture:
// the app receives the flag in each state and the logger still renders.
for (const example of [true, false]) {
  test(`the stubbed bootstrap can turn the example flag ${example ? 'on' : 'off'}`, async ({
    page,
  }) => {
    const bootstrap = page.waitForResponse('**/api/v1/teams/*/bootstrap')
    await signedInLogger(page, 'member', { example })
    expect((await (await bootstrap).json()).flags).toEqual(buildFlags({ example }))
  })
}
