/** Reads documents as they are stored, and says why one cannot be changed. */
import type { Row } from '@libsql/client'
import { conflict, notFound } from '../errors.js'
import { compileQuery, type QueryOptions } from '../query.js'
import type { Backlink, DocumentRecord, Setup } from './types.js'

export const toRecord = (row: Row): DocumentRecord => ({
  id: String(row.id),
  type: String(row.doc_type),
  draft: JSON.parse(String(row.draft_json)),
  published: row.published_json === null ? null : JSON.parse(String(row.published_json)),
  rev: String(row.rev),
  status: row.published_json === null ? 'draft' : 'published',
  hasChanges: row.published_json !== null && row.draft_json !== row.published_json,
  createdAt: Number(row.created_at),
  updatedAt: Number(row.updated_at),
  publishedAt: row.published_at === null ? null : Number(row.published_at),
})

export type Reader = ReturnType<typeof createReader>
export function createReader({ db, indexedFields }: Setup) {
  async function find(id: string): Promise<DocumentRecord | null> {
    const { rows } = await db.execute('SELECT * FROM documents WHERE id = ?', [id])
    return rows[0] ? toRecord(rows[0]) : null
  }
  async function get(id: string): Promise<DocumentRecord> {
    const record = await find(id)
    if (!record) throw notFound()
    return record
  }
  async function getMany(ids: string[]): Promise<Map<string, DocumentRecord>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const { rows } = await db.execute(`SELECT * FROM documents WHERE id IN (${unique.map(() => '?').join(', ')})`, unique)
    return new Map(rows.map((r) => [String(r.id), toRecord(r)]))
  }

  /** With `privateFields`, references in those do not count: see `compileQuery`. */
  async function list(options: QueryOptions, privateFields?: string[]): Promise<{ items: DocumentRecord[]; total: number; limit: number; offset: number }> {
    const query = compileQuery(options, indexedFields, privateFields)
    const [items, count] = await Promise.all([
      db.execute(query.select.sql, query.select.args), db.execute(query.count.sql, query.count.args),
    ])
    return { items: items.rows.map(toRecord), total: Number(count.rows[0].total), limit: query.limit, offset: query.offset }
  }

  async function backlinks(id: string): Promise<Backlink[]> {
    const { rows } = await db.execute(
      `SELECT r.source_id, r.field_path, r.weak, r.in_published, d.doc_type,
         coalesce(json_extract(d.draft_json, '$.title'), json_extract(d.draft_json, '$.name'), d.id) AS title
       FROM doc_refs r JOIN documents d ON d.id = r.source_id WHERE r.target_id = ? ORDER BY title, r.field_path`, [id])
    const bySource = new Map<string, Backlink>()
    for (const row of rows) {
      const sourceId = String(row.source_id)
      const link = bySource.get(sourceId)
        ?? { sourceId, type: String(row.doc_type), title: String(row.title), paths: [], weak: true, inPublished: false }
      link.paths.push(String(row.field_path))
      // One strong or published use is enough to count for the whole document.
      if (!row.weak) link.weak = false
      if (row.in_published) link.inPublished = true
      bySource.set(sourceId, link)
    }
    return [...bySource.values()]
  }

  /** For a write that changed nothing, because the `rev` was no longer current. */
  async function lostRace(id: string): Promise<never> {
    const current = await find(id)
    if (!current) throw notFound()
    throw conflict('rev_mismatch', 'This document was changed by someone else', { rev: current.rev })
  }

  /** Throws unless the document may be taken offline or removed. */
  async function assertNotReferenced(id: string, action: 'delete' | 'unpublish'): Promise<never | void> {
    const blocking = (await backlinks(id)).filter((b) => !b.weak && b.sourceId !== id && (action === 'delete' || b.inPublished))
    if (!blocking.length) return
    const users = blocking.length === 1 ? `"${blocking[0].title}"` : `${blocking.length} other documents`
    throw conflict('referenced', `Cannot ${action}: used by ${users}`, { backlinks: blocking })
  }

  return { find, get, getMany, list, backlinks, lostRace, assertNotReferenced }
}
