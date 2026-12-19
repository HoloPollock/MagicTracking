import { EraseRefused, eraseMember } from './erase-member'

// Operator entry point: see erase-member.ts. Connects to DATABASE_URL. Prints IDs and counts only.
const [membershipId, extra] = process.argv.slice(2)
if (!membershipId || extra) {
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.error('Usage: bun server/cli/erase-member.run.ts <membership-id>')
  process.exit(2)
}
const { db, pool } = await import('../db/client')
try {
  const result = await eraseMember(db, membershipId)
  if (result.status === 'already_erased') {
    // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
    console.log(`Membership ${membershipId} was already erased. Nothing changed.`)
  } else {
    // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
    console.log(
      `Erased the sign-in for membership ${membershipId}: ${result.accounts} account(s) and ` +
        `${result.sessions} session(s) deleted; membership(s) ${result.membershipIds.join(', ')} ` +
        `are now removed former members. Matches and decks are unchanged.` +
        (result.emptiedTeamIds.length > 0
          ? ` Team(s) ${result.emptiedTeamIds.join(', ')} had no other active member and are ` +
            `now marked empty; the daily purge deletes them in 30 days.`
          : ''),
    )
  }
} catch (e) {
  // A database error's text can include row values, so only our own refusals are printed.
  // eslint-disable-next-line no-console -- in tests/integration/log-redaction.test.ts
  console.error(e instanceof EraseRefused ? e.message : 'Erasure failed; nothing was changed.')
  process.exitCode = 1
} finally {
  await pool.end()
}
