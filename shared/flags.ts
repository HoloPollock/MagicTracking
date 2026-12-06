/**
 * Every feature flag (spike #260, design A). The only place a flag name exists: unknown keys are
 * type errors. Flags are off unless the server turns them on; the server is authoritative.
 */
export const FLAGS = {
  example: { description: 'Used only by tests; never guards a real feature.', ticket: '#282' },
} as const satisfies Record<string, { description: string; ticket: string }>

export type FlagKey = keyof typeof FLAGS

export const FLAG_KEYS = Object.keys(FLAGS) as FlagKey[]
