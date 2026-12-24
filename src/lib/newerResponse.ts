import type { z } from 'zod'
import { FLAG_KEYS } from '../../shared/flags'

type Json = Record<PropertyKey, unknown>

const at = (json: unknown, path: PropertyKey[]) =>
  path.reduce<unknown>((value, key) => (value as Json)[key], json) as Json

const isFlag = ([parent, key, ...deeper]: PropertyKey[]) =>
  parent === 'flags' && deeper.length === 0 && FLAG_KEYS.some((flag) => flag === key)

/**
 * Parses a response from a server that may be newer than this tab (#631): unknown fields are
 * dropped and a flag it no longer sends is off. The schemas stay strict, so tests still see drift.
 */
export function parseResponse<S extends z.ZodType>(schema: S, json: unknown) {
  const parsed = schema.safeParse(json)
  if (parsed.success) return parsed
  for (const issue of parsed.error.issues) {
    if (issue.code === 'unrecognized_keys') {
      const object = at(json, issue.path)
      for (const key of issue.keys) delete object[key]
      continue
    }
    if (!isFlag(issue.path)) return parsed
    const key = issue.path.at(-1)!
    const flags = at(json, ['flags'])
    if (key in flags) return parsed
    flags[key] = false
  }
  return schema.safeParse(json)
}
