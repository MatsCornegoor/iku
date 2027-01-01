import { createWriteStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Db } from '../core/db.js'
import type { StorageDriver } from '../core/media-store.js'

/** Sessions, sign-in codes and login attempts are left out: they are temporary and should not travel. */
const TABLES = ['documents', 'doc_refs', 'media_assets', 'users', 'document_versions', 'plugin_data'] as const
const PAGE = 200

function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  if (value instanceof ArrayBuffer) return `X'${Buffer.from(value).toString('hex')}'`
  const text = String(value)
  // Keeps every statement on one line, and avoids NUL bytes, which SQL text cannot contain.
  const parts = text.split(/([\n\r\0])/).filter(Boolean)
  if (parts.length < 2 && !/[\n\r\0]/.test(text)) return `'${text.replaceAll("'", "''")}'`
  return parts.map((p) => (/[\n\r\0]/.test(p) ? `char(${p.charCodeAt(0)})` : `'${p.replaceAll("'", "''")}'`)).join('||')
}

/** Real columns only; virtual ones are computed again on import. */
async function storedColumns(db: Db, table: string): Promise<string[]> {
  const { rows } = await db.execute(`SELECT name FROM pragma_table_xinfo('${table}') WHERE hidden = 0`)
  return rows.map((r) => String(r.name))
}

export interface ExportResult { documents: number; media: number; downloaded: number; missing: string[] }

/** Writes backup.sql (plain SQLite), media.json and optionally the media files themselves. */
export async function exportBundle({ db, storage, directory, withMedia }: { db: Db; storage: StorageDriver; directory: string; withMedia: boolean }): Promise<ExportResult> {
  await mkdir(directory, { recursive: true })
  // One read snapshot, so documents and their references match even while editors keep working.
  const snapshot = await db.client.transaction('read')
  const counts: Record<string, number> = {}
  const media: { id: string; key: string; url: string; mimeType: string; size: number }[] = []
  // The dump contains password hashes, so only the current user may read it.
  const out = createWriteStream(join(directory, 'backup.sql'), { mode: 0o600 })
  const write = (line: string) => new Promise<void>((done, fail) => out.write(`${line}\n`, (e) => (e ? fail(e) : done())))
  try {
    await write('-- Iku export. Load with: npx iku-cms import <folder>')
    const { rows: schema } = await snapshot.execute(
      `SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND tbl_name IN (${[...TABLES, 'sessions', 'login_attempts', 'login_codes', 'presence'].map((t) => `'${t}'`).join(',')}) ORDER BY type = 'index', name`)
    for (const row of schema) await write(`${String(row.sql).replace(/--.*$/gm, '').replace(/\s+/g, ' ')};`)
    for (const table of TABLES) {
      const columns = await storedColumns(db, table)
      let last = 0
      counts[table] = 0
      for (;;) {
        const { rows } = await snapshot.execute({ sql: `SELECT rowid AS _rowid, ${columns.join(', ')} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`, args: [last] })
        for (const row of rows) {
          await write(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((c) => literal(row[c])).join(', ')});`)
          if (table === 'media_assets') media.push({ id: String(row.id), key: String(row.storage_key), url: String(row.public_url), mimeType: String(row.mime_type), size: Number(row.size_bytes) })
        }
        counts[table] += rows.length
        if (rows.length < PAGE) break
        last = Number(rows.at(-1)!._rowid)
      }
    }
  } finally {
    snapshot.close()
    await new Promise((done) => out.end(done))
  }
  await writeFile(join(directory, 'media.json'), JSON.stringify(media, null, 2))

  const missing: string[] = []
  if (withMedia) {
    for (const item of media) {
      const file = join(directory, 'media', item.key)
      await mkdir(dirname(file), { recursive: true })
      try {
        await pipeline(await storage.read(item.key), createWriteStream(file))
      } catch {
        missing.push(item.key)
      }
    }
  }
  return { documents: counts.documents, media: media.length, downloaded: withMedia ? media.length - missing.length : 0, missing }
}

/** Loads backup.sql into an empty database. All or nothing. */
export async function importBundle(db: Db, directory: string): Promise<number> {
  const { rows } = await db.execute(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'documents'`)
  if (rows.length) throw new Error('The target database already contains a content lake. Import into an empty database.')
  const statements = (await readFile(join(directory, 'backup.sql'), 'utf8')).split('\n').filter((line) => line && !line.startsWith('--'))
  const transaction = await db.client.transaction('write')
  try {
    for (let i = 0; i < statements.length; i += 100) await transaction.batch(statements.slice(i, i + 100))
    await transaction.commit()
  } finally {
    transaction.close()
  }
  return statements.length
}

/** Points stored media URLs at a new public address after files moved to another bucket or host. */
export async function rebaseMedia(db: Db, storage: StorageDriver): Promise<number> {
  const { rows } = await db.execute('SELECT id, storage_key FROM media_assets')
  for (let i = 0; i < rows.length; i += 100) {
    await db.batch(rows.slice(i, i + 100).map((r) => ({ sql: 'UPDATE media_assets SET public_url = ? WHERE id = ?', args: [storage.publicUrl(String(r.storage_key)), String(r.id)] })))
  }
  return rows.length
}
