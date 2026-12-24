/**
 * The only way server code writes a log line or a CLI message. Never pass personal data (an email,
 * name, note, token, or cookie) or a database error's message, which can hold row values.
 */
export function serverLog(level: 'log' | 'info' | 'warn' | 'error', line: string) {
  console[level](line)
}
