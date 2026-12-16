/**
 * Postgres Store contract test. Skipped unless POSTGRES_URL is set.
 *
 *   POSTGRES_URL=postgres://kkachi:kkachi@localhost:5432/kkachi bun test server/test/postgres-store.test.ts
 *
 * `bun run test:postgres` starts a container via docker compose and sets it.
 */

import { test } from 'bun:test'
import { createPostgresDriver } from '../src/postgres-driver.ts'
import { createSqlStore } from '../src/sql-store.ts'
import { runStoreContract } from './store.contract.ts'

const URL = process.env.POSTGRES_URL

let previous: { close(): Promise<void> } | undefined

if (URL) {
  runStoreContract('postgres', async () => {
    // Close the previous test's client first: each driver opens its own pool, and
    // leaving them open exhausts the server's connection limit.
    await previous?.close().catch(() => {})
    const driver = createPostgresDriver(URL)
    const store = await createSqlStore(driver)
    previous = driver
    // Isolate tests sharing one database.
    await driver.run('DELETE FROM subscriptions')
    await driver.run('DELETE FROM seen_events')
    await driver.run('DELETE FROM watches')
    return store
  })
} else {
  test.skip('postgres store contract (set POSTGRES_URL to run)', () => {})
}
