/** Two-sided 95% normal quantile, exactly as agreed in BACKEND_ARCHITECTURE §9. */
export const WILSON_Z = 1.959963984540054

export interface RecordCounts {
  wins: number
  losses: number
  draws: number
}

export interface RecordSummary extends RecordCounts {
  total: number
  /** W + L: draws never enter the rate or the interval. */
  decisive: number
  /** W / (W + L) in [0, 1]; null when there are no decisive matches (never 0%). */
  winRate: number | null
  ciLower: number | null
  ciUpper: number | null
}

/** Win rate and two-sided 95% Wilson interval (BACKEND_ARCHITECTURE §9). No rounding. */
export function summarizeRecord({ wins, losses, draws }: RecordCounts): RecordSummary {
  for (const [name, count] of Object.entries({ wins, losses, draws })) {
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`${name} must be a non-negative integer, got ${count}`)
    }
  }
  const decisive = wins + losses
  const base = { wins, losses, draws, total: decisive + draws, decisive }
  if (decisive === 0) return { ...base, winRate: null, ciLower: null, ciUpper: null }

  const n = decisive
  const p = wins / n
  const z2 = WILSON_Z * WILSON_Z
  const denominator = 1 + z2 / n
  const center = (p + z2 / (2 * n)) / denominator
  const halfWidth = (WILSON_Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominator
  // A Wilson interval always contains p and lies in [0, 1]; clamping only absorbs floating-point
  // error at p = 0 or 1 (for example a lower bound of 5.6e-17 at 0–10, or an upper of 1 + 2e-16).
  return {
    ...base,
    winRate: p,
    ciLower: Math.min(p, Math.max(0, center - halfWidth)),
    ciUpper: Math.max(p, Math.min(1, center + halfWidth)),
  }
}
