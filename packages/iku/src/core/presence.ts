import type { Db } from './db.js'

export interface Beat { documentId: string; client: string; userId: string; editing: boolean; /** How often this client reports. */ seconds: number }
export interface Editor { client: string; userId: string; name: string; editing: boolean }

/** Who has a document open. Each open tab reports now and then, and is forgotten when it stops. */
export function createPresence(db: Db) {
  return {
    /** Reports a tab, and returns the others with the current revision, all in one round trip. */
    async beat({ documentId, client, userId, editing, seconds }: Beat): Promise<{ others: Editor[]; rev: string | null }> {
      const now = Date.now()
      const [, , others, current] = await db.batch([
        { sql: 'DELETE FROM presence WHERE expires_at <= ?', args: [now] },
        {
          sql: `INSERT INTO presence (document_id, client, user_id, editing, expires_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (document_id, client) DO UPDATE SET user_id = excluded.user_id, editing = excluded.editing, expires_at = excluded.expires_at`,
          // Long enough to survive one report that is late or lost.
          args: [documentId, client, userId, editing ? 1 : 0, now + seconds * 2500],
        },
        { sql: 'SELECT p.client, p.user_id, p.editing, u.name FROM presence p JOIN users u ON u.id = p.user_id WHERE p.document_id = ? AND p.client <> ? ORDER BY p.editing DESC, u.name', args: [documentId, client] },
        { sql: 'SELECT rev FROM documents WHERE id = ?', args: [documentId] },
      ])
      return {
        others: others.rows.map((r) => ({ client: String(r.client), userId: String(r.user_id), name: String(r.name), editing: !!r.editing })),
        rev: current.rows[0] ? String(current.rows[0].rev) : null,
      }
    },
    async leave(documentId: string, client: string, userId: string): Promise<void> {
      await db.execute('DELETE FROM presence WHERE document_id = ? AND client = ? AND user_id = ?', [documentId, client, userId])
    },
  }
}
export type Presence = ReturnType<typeof createPresence>
