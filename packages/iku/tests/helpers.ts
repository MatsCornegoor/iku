import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'
import { type Db, openDb } from '@/core/db'
import { migrate } from '@/core/migrate'

const TABLES = ['documents', 'doc_refs', 'search_texts', 'media_assets', 'access_keys', 'users', 'sessions', 'login_attempts', 'login_codes', 'login_devices', 'presence', 'document_versions', 'plugin_data']

export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'iku-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** A fresh database. With TEST_LIBSQL_URL set, the same tests run against a real libsql-server. */
export async function testDb(indexedFields: string[] = []): Promise<Db> {
  const remote = process.env.TEST_LIBSQL_URL
  const db = openDb(remote ?? `file:${join(tempDir(), 'test.db')}`)
  if (remote) await db.batch(TABLES.map((t) => ({ sql: `DROP TABLE IF EXISTS ${t}` })))
  await migrate(db, indexedFields)
  afterAll(() => db.close())
  return db
}
