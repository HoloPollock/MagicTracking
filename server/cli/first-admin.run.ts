import { bootstrapFirstAdmin } from './first-admin'

// Operator entry point: see first-admin.ts. Connects to DATABASE_URL.
const [providerId, accountId, displayName, teamName] = process.argv.slice(2)
if (
  (providerId !== 'google' && providerId !== 'discord') ||
  !accountId ||
  !displayName ||
  !teamName
) {
  console.error(
    'Usage: bun run admin:bootstrap -- <google|discord> <provider-account-id> "<display name>" "<team name>"',
  )
  process.exit(2)
}
const { db, pool } = await import('../db/client')
try {
  const result = await bootstrapFirstAdmin(db, { providerId, accountId, displayName, teamName })
  console.log(`Created team ${result.teamId} with admin membership ${result.membershipId}.`)
} finally {
  await pool.end()
}
