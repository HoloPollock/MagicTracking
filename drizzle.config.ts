import { defineConfig } from 'drizzle-kit'

// `generate` needs no database. Commands that connect read the URL from the environment only.
export default defineConfig({
  dialect: 'postgresql',
  schema: './server/db/schema/',
  out: './db/migrations/',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
})
