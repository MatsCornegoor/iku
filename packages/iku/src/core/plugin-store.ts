import { createHash, randomUUID } from 'node:crypto'
import type { Json } from './content-store.js'
import type { Db } from './db.js'
import { countUp } from './limits.js'

export interface StoredItem { id: string; createdAt: number; value: Json }
/** What a plugin keeps that is not content. Queries, the public API, previews, the assistant and the history cannot reach it: only the plugin itself can. */
export interface PluginStore {
  /** Gives the id. From `expiresAt` on nobody gets it any more, and it is deleted the next time that something is added or listed. */
  add: (value: Json, options?: { expiresAt?: number }) => Promise<string>
  /** Newest first. */
  list: (options?: { limit?: number; offset?: number }) => Promise<{ items: StoredItem[]; total: number }>
  get: (id: string) => Promise<StoredItem | null>
  /** Changes only these keys; `null` removes one. */
  update: (id: string, changes: Json) => Promise<void>
  /** For good. Tells whether it was there. */
  remove: (id: string) => Promise<boolean>
  /** Counts something, and tells whether it is still within `max` per `windowMs`. What is counted is stored as a hash. */
  within: (what: string, max: number, windowMs: number, amount?: number) => Promise<boolean>
}

export function createPluginStore(db: Db, plugin: string): PluginStore {
  const CURRENT = 'plugin = ? AND (expires_at IS NULL OR expires_at > ?)'
  const clean = () => ({ sql: 'DELETE FROM plugin_data WHERE plugin = ? AND expires_at <= ?', args: [plugin, Date.now()] })
  /** Otherwise the text of what was deleted stays in the file until its place is used again. In each batch, as every connection has this setting for itself. */
  const write = async (...statements: { sql: string; args: unknown[] }[]) => {
    const wipe = db.client.protocol === 'file' ? [{ sql: 'PRAGMA secure_delete = ON' }] : []
    return (await db.batch([...wipe, ...statements])).slice(wipe.length)
  }
  const read = (row: Record<string, unknown>): StoredItem => ({ id: String(row.id), createdAt: Number(row.created_at), value: JSON.parse(String(row.value_json)) })
  return {
    async add(value, { expiresAt } = {}) {
      const id = randomUUID()
      await write(clean(), { sql: 'INSERT INTO plugin_data (plugin, id, value_json, created_at, expires_at) VALUES (?, ?, ?, ?, ?)', args: [plugin, id, JSON.stringify(value), Date.now(), expiresAt ?? null] })
      return id
    },
    async list({ limit = 50, offset = 0 } = {}) {
      const [, { rows }, count] = await write(
        clean(),
        { sql: 'SELECT * FROM plugin_data WHERE plugin = ? ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?', args: [plugin, limit, offset] },
        { sql: 'SELECT count(*) AS total FROM plugin_data WHERE plugin = ?', args: [plugin] },
      )
      return { items: rows.map(read), total: Number(count.rows[0].total) }
    },
    async get(id) {
      const { rows } = await db.execute(`SELECT * FROM plugin_data WHERE id = ? AND ${CURRENT}`, [id, plugin, Date.now()])
      return rows[0] ? read(rows[0]) : null
    },
    async update(id, changes) { await write({ sql: 'UPDATE plugin_data SET value_json = json_patch(value_json, ?) WHERE id = ? AND plugin = ?', args: [JSON.stringify(changes), id, plugin] }) },
    async remove(id) { return (await write({ sql: 'DELETE FROM plugin_data WHERE id = ? AND plugin = ?', args: [id, plugin] }))[0].rowsAffected > 0 },
    within: async (what, max, windowMs, amount) => (await countUp(db, createHash('sha256').update(`plugin:${plugin}:${what}`).digest('hex'), windowMs, amount)) <= max,
  }
}
