import { FLAG_KEYS, type FlagKey } from '../flags'

/** A stored flag value; exactly the target matching its scope is set (null otherwise). */
export interface FlagRow {
  key: string
  teamId: string | null
  membershipId: string | null
  enabled: boolean
}

export interface FlagViewer {
  teamId: string
  membershipId: string
}

/**
 * Every declared flag for one viewer (spike #260): their membership row, else their team's row,
 * else the global row, else off. Rows for undeclared keys or other targets are ignored. A null
 * viewer (a route outside any team, MULTI_TEAM §7) reads the global rows only.
 */
export function resolveFlags(
  rows: readonly FlagRow[],
  viewer: FlagViewer | null,
): Record<FlagKey, boolean> {
  const value = (key: FlagKey) => {
    const mine = rows.filter((r) => r.key === key)
    const row =
      (viewer && mine.find((r) => r.membershipId === viewer.membershipId)) ??
      (viewer && mine.find((r) => r.teamId === viewer.teamId)) ??
      mine.find((r) => r.teamId === null && r.membershipId === null)
    return row?.enabled ?? false
  }
  return Object.fromEntries(FLAG_KEYS.map((key) => [key, value(key)])) as Record<FlagKey, boolean>
}
