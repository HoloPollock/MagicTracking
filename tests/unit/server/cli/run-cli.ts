import { vi } from 'vitest'

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`)
  }
}

/**
 * Runs an operator CLI entry (`() => import('…/x.run')`) in this process with `args` as its
 * arguments. Returns its exit code and everything it printed. An error the entry lets escape is
 * rethrown, so a CLI that would crash with a stack trace fails the test.
 */
export async function runCli(entry: () => Promise<unknown>, args: string[]) {
  const lines: string[] = []
  const capture = (...parts: unknown[]) => void lines.push(parts.join(' '))
  const spies = [
    vi.spyOn(console, 'log').mockImplementation(capture),
    vi.spyOn(console, 'error').mockImplementation(capture),
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Exit(Number(code ?? 0))
    }),
  ]
  const argv = process.argv
  process.argv = ['bun', 'cli', ...args]
  vi.resetModules() // the entry is a top-level script: it must run again on every import
  try {
    await entry()
    return { code: Number(process.exitCode ?? 0), output: lines.join('\n') }
  } catch (e) {
    if (!(e instanceof Exit)) throw e
    return { code: e.code, output: lines.join('\n') }
  } finally {
    process.exitCode = undefined
    process.argv = argv
    for (const spy of spies) spy.mockRestore()
  }
}
