import { inspect } from 'node:util'
import { vi } from 'vitest'

/**
 * Records into `output` everything written from now until `vi.restoreAllMocks()`: every console
 * level, and raw stdout and stderr. Each non-string argument is inspected in full, so a logged
 * object or error can't hide what it holds.
 */
export function captureOutput(output: string[]) {
  const record = (...args: unknown[]) =>
    void output.push(
      args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 10 }))).join(' '),
    )
  for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, level).mockImplementation(record)
  }
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
      record(chunk instanceof Uint8Array ? Buffer.from(chunk).toString() : chunk)
      return true
    })
  }
}
