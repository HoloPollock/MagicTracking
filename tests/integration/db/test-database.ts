import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { inject } from 'vitest'

/**
 * This test file's own database, cloned from the run's migrated template (global-setup.ts), so
 * files never see each other's rows (#483). Vitest isolates modules per test file, so each file
 * that imports this gets a fresh clone; global teardown drops them all.
 */
async function cloneTemplate(): Promise<string> {
  const template = inject('templateDatabase')
  const name = `${template}_${randomBytes(4).toString('hex')}`
  const client = new pg.Client({ connectionString: inject('serverUrl') })
  await client.connect()
  try {
    await client.query(`CREATE DATABASE ${name} TEMPLATE ${template}`)
  } finally {
    await client.end()
  }
  const url = new URL(inject('serverUrl'))
  url.pathname = `/${name}`
  return url.href
}

export const databaseUrl = await cloneTemplate()
