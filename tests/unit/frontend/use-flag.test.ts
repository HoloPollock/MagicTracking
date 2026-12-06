import { afterEach, describe, expect, it } from 'vitest'
import { useFlag } from '../../../src/composables/useFlag'
import { clearPrivateState, resetSessionForTests } from '../../../src/composables/useSession'
import { withFlags } from './session-fixture'

afterEach(() => resetSessionForTests())

describe('useFlag', () => {
  it('is on when the bootstrap turns the flag on', async () => {
    await withFlags({ example: true })
    expect(useFlag('example').value).toBe(true)
  })

  it('is off when the bootstrap turns the flag off', async () => {
    await withFlags({ example: false })
    expect(useFlag('example').value).toBe(false)
  })

  it('is off before the bootstrap loads and after sign-out', async () => {
    const flag = useFlag('example')
    expect(flag.value).toBe(false)
    await withFlags({ example: true })
    expect(flag.value).toBe(true) // reactive: the same ref follows the session
    clearPrivateState('unauthenticated')
    expect(flag.value).toBe(false)
  })

  it('withFlags keeps the fixture value for flags it does not name', async () => {
    await withFlags({})
    expect(useFlag('example').value).toBe(false)
  })
})
