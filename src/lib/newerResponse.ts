import type { z } from 'zod'
import { FLAG_KEYS } from '../../shared/flags'

type Fix = () => void
type Json = Record<PropertyKey, unknown>

const at = (json: unknown, path: PropertyKey[]) =>
  path.reduce<unknown>((value, key) => (value as Json)[key], json) as Json

/** What makes `json` fit, or undefined when any issue is more than a server version apart. */
function fixesFor(
  json: unknown,
  issues: readonly z.core.$ZodIssue[],
  base: PropertyKey[] = [],
): Fix[] | undefined {
  const fixes: Fix[] = []
  for (const issue of issues) {
    const path = [...base, ...issue.path]
    if (issue.code === 'unrecognized_keys') {
      const object = at(json, path)
      fixes.push(() => issue.keys.forEach((key) => delete object[key]))
    } else if (issue.code === 'invalid_union') {
      const option = issue.errors.map((errors) => fixesFor(json, errors, path)).find(Boolean)
      if (!option) return undefined
      fixes.push(...option)
    } else {
      const [parent, key, ...deeper] = path
      const isFlag = parent === 'flags' && deeper.length === 0 && FLAG_KEYS.some((f) => f === key)
      if (!isFlag) return undefined
      const flags = at(json, ['flags'])
      if (key! in flags) return undefined
      fixes.push(() => (flags[key!] = false))
    }
  }
  return fixes
}

/**
 * Parses a response from a server that may be newer than this tab (#631): unknown fields are
 * dropped and a flag it no longer sends is off. The schemas stay strict, so tests still see drift.
 */
export function parseResponse<S extends z.ZodType>(schema: S, json: unknown) {
  const parsed = schema.safeParse(json)
  if (parsed.success) return parsed
  const fixes = fixesFor(json, parsed.error.issues)
  if (!fixes) return parsed
  for (const fix of fixes) fix()
  return schema.safeParse(json)
}
