import { FirstAdminRefused, bootstrapFirstAdmin } from './first-admin'

// Operator entry point: see first-admin.ts. Connects to DATABASE_URL.
const [providerId, accountId, displayName, teamName] = process.argv.slice(2)
if (
  (providerId !== 'google' && providerId !== 'discord') ||
  !accountId ||
  !displayName ||
  !teamName
) {
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.error(
    'Usage: bun run admin:bootstrap -- <google|discord> <provider-account-id> "<display name>" "<team name>"',
  )
  process.exit(2)
}
const { db, pool } = await import('../db/client')
try {
  const result = await bootstrapFirstAdmin(db, { providerId, accountId, displayName, teamName })
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.log(`Created team ${result.teamId} with admin membership ${result.membershipId}.`)
} catch (e) {
  // A database error's text can include row values (the name, the account id), so only our own
  // refusals are printed.
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.error(
    e instanceof FirstAdminRefused ? e.message : 'Bootstrap failed; nothing was changed.',
  )
  process.exitCode = 1
} finally {
  await pool.end()
}
