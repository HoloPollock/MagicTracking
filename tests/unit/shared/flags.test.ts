import { describe, expect, it } from 'vitest'
import { FLAG_KEYS, FLAGS } from '../../../shared/flags'

describe('flag registry', () => {
  // Adding or removing a flag changes this list, so it shows up in review (#260).
  it('declares exactly these flags', () => {
    expect([...FLAG_KEYS].sort()).toEqual(['example', 'matchDetails', 'multiTeam', 'seasons'])
  })

  it('gives every flag a description and a ticket', () => {
    for (const flag of Object.values(FLAGS)) {
      expect(flag.description).not.toBe('')
      expect(flag.ticket).toMatch(/^#\d+$/)
    }
  })
})
