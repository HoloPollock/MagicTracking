import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import { chownSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    databaseUrl: string
  }
}

const MIGRATIONS = 'db/migrations'
const MISSING_POSTGRES =
  'Integration tests need PostgreSQL. Either set TEST_DATABASE_URL to a throwaway local database, ' +
  'or install PostgreSQL server binaries (initdb and pg_ctl on PATH or in /usr/lib/postgresql/<version>/bin). ' +
  'See tests/README.md.'

/** Directory holding initdb/pg_ctl: PATH first, then the newest Debian/Ubuntu install. */
function findPostgresBin(): string | undefined {
  try {
    execFileSync('initdb', ['--version'], { stdio: 'ignore' })
    return ''
  } catch {
    const root = '/usr/lib/postgresql'
    const versions = existsSync(root) ? readdirSync(root).sort((a, b) => Number(b) - Number(a)) : []
    return versions.map((v) => join(root, v, 'bin')).find((dir) => existsSync(join(dir, 'initdb')))
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject()))
    })
  })
}

/** Starts a throwaway trust-auth cluster on 127.0.0.1; returns its URL and a stop function. */
async function startCluster(bin: string): Promise<{ url: string; stop: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), 'magictracking-pg-'))
  // Postgres refuses to run as root, so the sandbox (root) runs it as the `postgres` user.
  const asUser: ExecFileSyncOptions = { stdio: 'ignore' }
  if (process.getuid?.() === 0) {
    const uid = Number(execFileSync('id', ['-u', 'postgres']))
    const gid = Number(execFileSync('id', ['-g', 'postgres']))
    chownSync(dir, uid, gid)
    Object.assign(asUser, { uid, gid })
  }
  const data = join(dir, 'data')
  const port = await freePort()
  const run = (cmd: string, args: string[]) => execFileSync(join(bin, cmd), args, asUser)
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres', '-E', 'UTF8', '--no-sync'])
    run('pg_ctl', [
      ...['-D', data, '-l', join(dir, 'server.log'), '-w', 'start'],
      ...['-o', `-p ${port} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off`],
    ])
  } catch (err) {
    rmSync(dir, { recursive: true, force: true })
    throw err
  }
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres`,
    stop: () => {
      run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop'])
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export default async function setup(project: TestProject): Promise<() => void> {
  let url = process.env.TEST_DATABASE_URL
  let stop = () => {}
  if (!url) {
    const bin = findPostgresBin()
    if (bin === undefined) throw new Error(MISSING_POSTGRES)
    ;({ url, stop } = await startCluster(bin))
  }

  // Until the first schema ticket generates migrations, there is no drizzle journal to apply.
  if (existsSync(join(MIGRATIONS, 'meta', '_journal.json'))) {
    const pool = new pg.Pool({ connectionString: url, max: 1 })
    try {
      await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS })
    } catch (err) {
      stop() // Vitest never gets the teardown if setup throws.
      throw err
    } finally {
      await pool.end()
    }
  }

  project.provide('databaseUrl', url)
  return stop
}
