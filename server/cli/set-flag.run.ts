import { FlagRefused, parseFlagArgs, pruneFlags, setFlag } from './set-flag'

// Operator entry point: see set-flag.ts. Connects to DATABASE_URL. Prints IDs only.
const command = parseFlagArgs(process.argv.slice(2))
if (!command) {
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.error(
    'Usage: bun server/cli/set-flag.run.ts <key> on|off [--team <id> | --membership <id>]\n' +
      '       bun server/cli/set-flag.run.ts --prune',
  )
  process.exit(2)
}
const { db, pool } = await import('../db/client')
try {
  if (command.action === 'prune') {
    // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
    console.log(`Deleted ${await pruneFlags(db)} row(s) for undeclared flags.`)
  } else {
    const { key, enabled, target } = command
    await setFlag(db, key, enabled, target)
    const where = target.scope === 'global' ? 'globally' : `for ${target.scope} ${target.id}`
    // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
    console.log(`Flag ${key} is now ${enabled ? 'on' : 'off'} ${where}.`)
  }
} catch (e) {
  // A database error's text can include row values, so only our own refusals are printed.
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.error(
    e instanceof FlagRefused ? e.message : 'Setting the flag failed; nothing was changed.',
  )
  process.exitCode = 1
} finally {
  await pool.end()
}
