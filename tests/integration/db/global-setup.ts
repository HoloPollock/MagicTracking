import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chownSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { dropDatabase } from './drop-database'

declare module 'vitest' {
  interface ProvidedContext {
    /** The server's own database: only for creating and dropping databases (test-database.ts). */
    serverUrl: string
    /** Migrated, closed to connections; each test file clones it. Its name prefixes the clones. */
    templateDatabase: string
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

  // One template per run; per-file clones are named `<template>_<suffix>` so teardown finds them.
  const template = `it_${randomBytes(4).toString('hex')}`
  const pool = new pg.Pool({ connectionString: url, max: 8 })
  const admin = drizzle(pool)
  const endSessions = (prefix: string) =>
    pool.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE starts_with(datname, $1) AND pid <> pg_backend_pid()',
      [prefix],
    )
  const teardown = async () => {
    try {
      // Every test worker has exited, so the only sessions left are a pooler's idle ones (#346);
      // ending them lets each plain drop go through instead of waiting 5 s first.
      await endSessions(template)
      const { rows } = await pool.query<{ datname: string }>(
        'SELECT datname FROM pg_database WHERE starts_with(datname, $1)',
        [`${template}_`],
      )
      // allSettled: one failed drop must not skip the others or the template.
      const drops = await Promise.allSettled(rows.map((r) => dropDatabase(admin, r.datname)))
      await dropDatabase(admin, template)
      for (const d of drops) if (d.status === 'rejected') throw d.reason
    } finally {
      await pool.end().finally(stop)
    }
  }

  try {
    await admin.execute(sql.raw(`CREATE DATABASE ${template}`))
    const templateUrl = new URL(url)
    templateUrl.pathname = `/${template}`
    const migratePool = new pg.Pool({ connectionString: templateUrl.href, max: 1 })
    try {
      await migrate(drizzle(migratePool), { migrationsFolder: MIGRATIONS })
    } finally {
      await migratePool.end()
    }
    // Cloning needs the template free of sessions; a pooler (Neon's) keeps its server sessions
    // open after the client pool ends (#346), so close it to connections and end those.
    await admin.execute(sql.raw(`ALTER DATABASE ${template} WITH ALLOW_CONNECTIONS false`))
    await endSessions(template)
  } catch (err) {
    await teardown() // Vitest never gets the teardown if setup throws.
    throw err
  }

  project.provide('serverUrl', url)
  project.provide('templateDatabase', template)
  return teardown
}
