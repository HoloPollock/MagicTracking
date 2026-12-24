// Which migrations has a database not applied yet, and which of them need a person's review before production
// (#442)? Used by .github/workflows/migrate.yml. Run from the repository root, with the applied `created_at`
// values on stdin, one per line:
//   psql "$DATABASE_URL" -At -c 'select created_at from drizzle.__drizzle_migrations' | node scripts/ops/pending-migrations.ts
// Prints `pending=<tags>` and `review=<tags>` for $GITHUB_OUTPUT, and each statement to review on stderr.
import { readFileSync } from 'node:fs'

export type JournalEntry = { tag: string; when: number }

/** Drizzle stores a migration's journal `when` as `created_at`, so that is its identity here too. */
export function pendingMigrations(journal: JournalEntry[], applied: number[]): JournalEntry[] {
  const done = new Set(applied)
  return journal.filter((entry) => !done.has(entry.when))
}

/** One statement per item: whole-line comments dropped, literals and names simplified, lower case. */
function statements(sql: string): string[] {
  return sql
    .replace(/--> statement-breakpoint/g, ';')
    .replace(/^\s*--.*$/gm, '')
    .split(';')
    .map((s) =>
      s
        .replace(/'(?:[^']|'')*'/g, 'literal')
        .replace(/"public"\./g, '')
        // A column called "drop" must not read as a keyword. "Deck" keeps its quotes, so it is held:
        // in lower case it would pass for "deck".
        .replace(/"([a-z0-9_]+)"/g, 'id_$1')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase(),
    )
    .filter((s) => s !== '')
}

function withoutBrackets(s: string): string {
  const inner = s.replace(/\([^()]*\)/g, '')
  return inner === s ? s : withoutBrackets(inner)
}

/**
 * Statements that aren't on a short list of changes the live code can't notice: a new table, type, or
 * plain index, a new column that is nullable or has a default, a foreign key on a new column, and
 * anything on a table created in the same batch. Everything else is returned, so an unknown statement
 * waits for a person instead of running. `created` carries new tables and columns across a batch.
 */
export function statementsToReview(sql: string, created = new Set<string>()): string[] {
  return statements(sql).filter((s) => {
    if (/--|\/\*|\$|'|"/.test(s)) return true // inline comments, function bodies, unmatched quotes
    if (/\bif not exists\b/.test(s)) return true // may already exist, so it isn't known to be new

    const table = /^create table (\w+) \(/.exec(s)
    if (table) {
      created.add(table[1]!)
      return false
    }
    if (/^create type \w+ as enum/.test(s)) return false

    const index = /^create (unique )?index \w+ on (\w+)/.exec(s)
    if (index) return !!index[1] && !created.has(index[2]!)

    const alter = /^alter table (\w+) (.+)$/.exec(s)
    if (!alter) return true
    const [name, action] = [alter[1]!, alter[2]!]
    if (created.has(name)) return false
    // A comma outside brackets starts a second action ("add column a int, drop column b").
    if (withoutBrackets(action).includes(',')) return true

    const column = /^add column (\w+) (.+)$/.exec(action)
    if (column) {
      const type = column[2]!
      if (/\b(unique|primary|check)\b/.test(type)) return true
      if (/\bnot null\b/.test(type) && !/\bdefault\b(?! null\b)/.test(type)) return true
      created.add(`${name}.${column[1]}`)
      return false
    }
    const foreignKey = /^add constraint \w+ foreign key \(([^)]+)\)/.exec(action)
    if (foreignKey) {
      if (/\bmatch full\b/.test(action)) return true // rejects rows that leave the new column empty
      return !foreignKey[1]!.split(/, ?/).some((c) => created.has(`${name}.${c}`))
    }
    return true
  })
}

if (process.argv[1]?.endsWith('pending-migrations.ts')) {
  const applied = readFileSync(0, 'utf8').split('\n').filter(Boolean).map(Number)
  // An empty or garbled list would make every migration look new; stop instead of guessing.
  if (applied.length === 0 || applied.some((n) => !Number.isSafeInteger(n)))
    throw new Error('stdin must hold the applied created_at values, one per line')
  const { entries } = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as {
    entries: JournalEntry[]
  }
  const pending = pendingMigrations(entries, applied)
  const created = new Set<string>()
  const review = pending.filter(({ tag }) => {
    const found = statementsToReview(readFileSync(`db/migrations/${tag}.sql`, 'utf8'), created)
    for (const s of found) console.error(`review ${tag}: ${s.slice(0, 200)}`)
    return found.length > 0
  })
  const tags = (list: JournalEntry[]) => list.map((entry) => entry.tag).join(' ')
  console.log(`pending=${tags(pending)}\nreview=${tags(review)}`)
}
