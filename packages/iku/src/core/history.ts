import type { Db } from './db.js'
import { notFound } from './errors.js'
import type { Json } from './content-store.js'

export type VersionKind = 'edited' | 'published' | 'unpublished' | 'discarded' | 'restored' | 'imported'
export interface DocumentVersion {
  id: number
  kind: VersionKind
  /** Null when it was not made by someone in the studio, or when that account is gone. */
  user: { id: string; name: string } | null
  startedAt: number
  updatedAt: number
}
export interface HistoryConfig {
  /** How many versions to keep per document. 50 by default. */
  versions?: number
}

/** Changes one person makes within this time are kept as one version. */
const SESSION_MS = 10 * 60_000
const GUARD = 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND rev = ?)'

export interface Change {
  id: string
  /** The new revision. Nothing is recorded when the write it belongs to lost a race. */
  rev: string
  kind: VersionKind
  content: Json
  userId?: string
  now: number
  /** How the document was before, for documents from before there was a history. */
  before?: { draft: Json; published: Json | null; updatedAt: number; publishedAt: number | null }
  /** Starts a new version even within a session, so that what was there stays available. */
  checkpoint?: boolean
}

/** Statements to run in the same transaction as the change itself. */
export function historyStatements({ id, rev, kind, content, userId, now, before, checkpoint }: Change, keep: number) {
  if (!keep) return []
  const json = JSON.stringify(content)
  const user = userId ?? null
  const insert = (values: { kind: VersionKind; json: string; rev: string; user: string | null; at: number }, condition: string, ...args: unknown[]) => ({
    sql: `INSERT INTO document_versions (document_id, kind, content_json, rev, user_id, started_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${GUARD} AND ${condition}`,
    args: [id, values.kind, values.json, values.rev, values.user, values.at, values.at, id, rev, ...args],
  })
  const none = 'NOT EXISTS (SELECT 1 FROM document_versions WHERE document_id = ?)'
  const old = before && { draft: JSON.stringify(before.draft), published: before.published && JSON.stringify(before.published) }
  return [
    ...(old?.published ? [insert({ kind: 'published', json: old.published, rev: 'before', user: null, at: before!.publishedAt ?? before!.updatedAt }, none, id)] : []),
    ...(old && old.draft !== old.published ? [insert({ kind: 'edited', json: old.draft, rev: 'before', user: null, at: before!.updatedAt },
      `NOT EXISTS (SELECT 1 FROM document_versions WHERE document_id = ? AND (rev <> 'before' OR kind = 'edited'))`, id)] : []),
    // Goes on with the last version when that is this person's current session.
    ...(checkpoint || (kind !== 'edited' && kind !== 'published') ? [] : [{
      sql: `UPDATE document_versions SET kind = ?, content_json = ?, rev = ?, updated_at = ?
        WHERE id = (SELECT max(id) FROM document_versions WHERE document_id = ?) AND kind = 'edited' AND rev <> 'before' AND user_id IS ? AND ${kind === 'published' ? 'content_json = ?' : 'started_at > ?'} AND ${GUARD}`,
      args: [kind, json, rev, now, id, user, kind === 'published' ? json : now - SESSION_MS, id, rev],
    }]),
    insert({ kind, json, rev, user, at: now }, 'NOT EXISTS (SELECT 1 FROM document_versions WHERE document_id = ? AND rev = ?)', id, rev),
    {
      sql: `DELETE FROM document_versions WHERE document_id = ? AND id NOT IN (SELECT id FROM document_versions WHERE document_id = ? ORDER BY id DESC LIMIT ?)`,
      args: [id, id, keep],
    },
  ]
}

export async function listVersions(db: Db, documentId: string): Promise<DocumentVersion[]> {
  const { rows } = await db.execute(
    `SELECT v.id, v.kind, v.started_at, v.updated_at, u.id AS user_id, u.name FROM document_versions v LEFT JOIN users u ON u.id = v.user_id WHERE v.document_id = ? ORDER BY v.id DESC`, [documentId])
  return rows.map((r) => ({
    id: Number(r.id), kind: r.kind as VersionKind, user: r.user_id === null ? null : { id: String(r.user_id), name: String(r.name) }, startedAt: Number(r.started_at), updatedAt: Number(r.updated_at),
  }))
}

export async function versionContent(db: Db, documentId: string, versionId: number): Promise<Json> {
  const { rows } = await db.execute('SELECT content_json FROM document_versions WHERE document_id = ? AND id = ?', [documentId, versionId])
  if (!rows[0]) throw notFound('Version')
  return JSON.parse(String(rows[0].content_json))
}
