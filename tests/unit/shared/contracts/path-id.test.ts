import { describe, expect, it } from 'vitest'
import { isPathId, pathIdSchema } from '../../../../shared/contracts/common'

describe('path ids', () => {
  it('accepts any 8-4-4-4-12 hex id, in either case and of any UUID version', () => {
    for (const id of [
      'a3bb189e-8bf9-4888-9912-ace4e6543002',
      'A3BB189E-8BF9-4888-9912-ACE4E6543002',
      '00000000-0000-0000-0000-000000000001',
    ])
      expect(isPathId(id)).toBe(true)
  })

  it('rejects anything a uuid column could not hold in that form', () => {
    for (const id of [
      '',
      'abc',
      '1',
      'a3bb189e8bf948889912ace4e6543002',
      '{a3bb189e-8bf9-4888-9912-ace4e6543002}',
      'a3bb189e-8bf9-4888-9912-ace4e654300g',
      'a3bb189e-8bf9-4888-9912-ace4e65430021',
      ' a3bb189e-8bf9-4888-9912-ace4e6543002',
      "a3bb189e-8bf9-4888-9912-ace4e6543002' or 1=1",
    ]) {
      expect(isPathId(id)).toBe(false)
      expect(pathIdSchema.safeParse(id).success).toBe(false)
    }
  })
})
