import { afterEach, describe, expect, it } from 'vitest'
import { useFlag } from '../../../src/composables/useFlag'
import { clearPrivateState, resetSessionForTests } from '../../../src/composables/useSession'
import { withFlags } from './session-fixture'

afterEach(() => resetSessionForTests())

describe('useFlag', () => {
  it.each([true, false])('follows the bootstrap when it sets the flag to %s', async (on) => {
    await withFlags({ example: on })
    expect(useFlag('example').value).toBe(on)
  })

  it('is off before the bootstrap loads and after sign-out', async () => {
    const flag = useFlag('example')
    expect(flag.value).toBe(false)
    await withFlags({ example: true })
    expect(flag.value).toBe(true) // reactive: the same ref follows the session
    clearPrivateState('unauthenticated')
    expect(flag.value).toBe(false)
  })
})
