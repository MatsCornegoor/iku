/** The database and the files that a command works on. */
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ResolvedConfig } from '../../core/config.js'
import { type Db, openDb } from '../../core/db.js'
import type { Env } from '../../core/env.js'
import { createMediaStore, createStorage } from '../../core/media-store.js'
import { type Cms, createCms } from '../../server/cms.js'
import { openContent } from '../../server/plugins.js'

export type ContentCms = Pick<Cms, 'config' | 'db' | 'content' | 'media'>

/** Opens the database without making tables or changing anything. One that does not exist yet counts as empty, and is then `missing`. */
export async function openForReading(config: ResolvedConfig, env: Env): Promise<{ cms: ContentCms; missing: boolean; close: () => Promise<void> }> {
  const connect = (db: Db): ContentCms => ({
    config, db, media: createMediaStore({ db, storage: createStorage(env) }),
    content: openContent(db, config).content,
  })
  const local = env.LIBSQL_URL.startsWith('file:')
  if (!local || existsSync(env.LIBSQL_URL.slice('file:'.length).split('?')[0])) {
    const db = openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN)
    try {
      const { rows } = await db.execute(`SELECT name FROM sqlite_master WHERE name IN ('documents', 'media_assets', 'document_versions')`)
      if (rows.length === 3) return { cms: connect(db), missing: false, close: async () => db.close() }
      if (rows.length) throw new Error('This database is from an older version. Run `npx iku-cms migrate` first')
      db.close()
    } catch (error) { db.close(); throw error }
  }
  const folder = await mkdtemp(join(tmpdir(), 'iku-empty-'))
  const empty = { LIBSQL_URL: `file:${join(folder, 'empty.db')}`, LIBSQL_AUTH_TOKEN: undefined, ADMIN_EMAIL: undefined, ADMIN_PASSWORD: undefined }
  const cms = await createCms(config, { env: { ...env, ...empty } })
  return { cms, missing: true, close: async () => { cms.db.close(); await rm(folder, { recursive: true, force: true }) } }
}

/** Where the content goes, without anything secret that is in the address. */
export function targetOf(env: Env) {
  const remote = !env.LIBSQL_URL.startsWith('file:')
  let place = env.LIBSQL_URL.split('?')[0]
  if (remote) {
    const { protocol, host, pathname } = new URL(place)
    place = `${protocol}//${host}${pathname === '/' ? '' : pathname}`
  }
  const endpoint = env.S3_ENDPOINT ? ` at ${new URL(env.S3_ENDPOINT).host}` : ''
  const files = env.S3_BUCKET ? { remote: true, place: `bucket ${env.S3_BUCKET}${endpoint}` } : { remote: false, place: env.MEDIA_DIR }
  return { database: { remote, place }, files }
}

const FILES_STAY_HERE = 'Note: the database is remote, but files go to a folder on this computer, where the site may not find them. '
  + 'Set S3_* to the storage of the site'

export function describeTarget({ database, files }: ReturnType<typeof targetOf>): string[] {
  return [
    `Database: ${database.place}${database.remote ? '   REMOTE: on a server, and maybe of a live site' : ''}`,
    `Files:    ${files.place}${files.remote ? '   REMOTE' : ''}`,
    ...(database.remote && !files.remote ? [FILES_STAY_HERE] : []),
  ]
}
