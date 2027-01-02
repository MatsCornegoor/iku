/** Writes many documents at once, as they are: for importers, and for content from files. */
import { randomUUID } from 'node:crypto'
import { isConstraintError } from '../db.js'
import { badRequest, conflict } from '../errors.js'
import type { Derived } from './derived.js'
import { ID, INSERT_DRAFT, UPDATE_DRAFT, withLanguage } from './drafts.js'
import { assertNotStopped, slugTaken } from './publish.js'
import type { Reader } from './read.js'
import type { AppliedDocument, DocumentRecord, ImportedDocument, Publishing, Setup, Statement } from './types.js'

/** Starts the `rev` of everything that `applyAll` wrote. Any other change gives a document another `rev`. */
export const APPLIED = 'apply-'

const REPLACED = ['draft_json', 'published_json', 'rev', 'updated_at', 'published_at'].map((c) => `${c} = excluded.${c}`).join(', ')

/** Before anything is written, as a large import is not one transaction. */
function assertImportable(ids: string[]) {
  const seen = new Set<string>()
  for (const id of ids) {
    if (!ID.test(id)) throw badRequest(`Invalid document id "${id}"`)
    if (seen.has(id)) throw badRequest(`The id "${id}" is there twice. Give each document an id of its own`)
    seen.add(id)
  }
}

/** Breaks off the whole transaction when the condition is true, as a draft cannot be empty. */
const stopIf = (condition: string, args: unknown[]): Statement => ({
  sql: `INSERT INTO documents (id, draft_json, rev, created_at, updated_at) SELECT '${APPLIED}stop', NULL, '', 0, 0 WHERE ${condition}`, args,
})

export function createImporter({ db, schema, translations, events }: Setup, { getMany }: Reader, { derivedStatements, recorded }: Derived) {
  /** Writes documents as they are, without validation. For importers. Existing ids are kept unless `replace` is set. */
  async function importMany(
    documents: ImportedDocument[], { replace = false } = {},
  ): Promise<{ created: string[]; replaced: string[]; skipped: string[] }> {
    assertImportable(documents.map((d) => d.id))
    const result = { created: [] as string[], replaced: [] as string[], skipped: [] as string[] }
    const existing = await getMany(documents.map((d) => d.id))
    const publishing = !events ? [] : documents.flatMap(({ id, published }) => {
      const before = existing.get(id)
      const document = withLanguage(translations, published)
      if (!document || (before && (!replace || JSON.stringify(before.published) === JSON.stringify(document)))) return []
      return [{ id, type: String(document._type), document, previous: before?.published ?? null }]
    })
    await assertNotStopped(events, publishing)
    for (let i = 0; i < documents.length; i += 50) {
      await db.batch(documents.slice(i, i + 50).flatMap((d) => {
        const known = existing.has(d.id)
        if (known && !replace) { result.skipped.push(d.id); return [] }
        result[known ? 'replaced' : 'created'].push(d.id)
        const rev = randomUUID()
        const draft = withLanguage(translations, d.draft)
        const published = d.published && JSON.stringify(withLanguage(translations, d.published))
        const publishedAt = d.published ? d.publishedAt ?? d.updatedAt : null
        return [
          {
            sql: `INSERT INTO documents (id, draft_json, published_json, rev, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET ${REPLACED}`,
            args: [d.id, JSON.stringify(draft), published, rev, d.createdAt, d.updatedAt, publishedAt],
          },
          ...derivedStatements(d.id, rev, d.draft, d.published),
          ...(known ? recorded({ id: d.id, rev, kind: 'imported', content: draft, now: Date.now(), before: existing.get(d.id) }) : []),
        ]
      }))
    }
    for (const p of publishing) await events?.after(p)
    return result
  }

  /** What `applyAll` does for one document. `last` is for after all documents. */
  function applied({ id, draft, rev, write, publish }: AppliedDocument, before: DocumentRecord | undefined, now: number) {
    if (!ID.test(id)) throw badRequest(`Invalid document id "${id}"`)
    const json = JSON.stringify(draft)
    let current = rev
    const next = () => (current = `${APPLIED}${randomUUID()}`)
    const own: Statement[] = []
    const last: Statement[] = []
    if (write) {
      const old = current
      const to = next()
      own.push(
        old === null ? { sql: INSERT_DRAFT, args: [id, json, to, now, now] } : { sql: UPDATE_DRAFT, args: [json, to, now, id, old] },
        ...derivedStatements(id, to, draft, before?.published ?? null),
        ...recorded({ id, rev: to, kind: 'imported', content: draft, now, before }),
      )
    }
    if (publish) {
      const old = current
      const to = next()
      own.push(
        { sql: 'UPDATE documents SET published_json = draft_json, published_at = ?, rev = ? WHERE id = ? AND rev = ?', args: [now, to, id, old] },
        ...derivedStatements(id, to, draft, draft),
        ...recorded({ id, rev: to, kind: 'published', content: draft, now, before }),
      )
      // Only at the end, so that two documents can trade slugs.
      const taken = slugTaken(schema, id, draft)
      if (taken) last.push(stopIf(taken.sql, taken.args))
    }
    own.push(stopIf('NOT EXISTS (SELECT 1 FROM documents WHERE id = ? AND rev = ?)', [id, current]))
    return { own, last }
  }

  /**
   * Writes drafts and publishes them in one transaction: all of them, or none. So documents that refer to
   * each other go online together. Like `importMany`, it does not validate, and `readOnly` does not count.
   */
  async function applyAll(changes: AppliedDocument[]): Promise<void> {
    if (!changes.length) return
    const existing = await getMany(changes.map((c) => c.id))
    const publishing = changes.filter((c) => c.publish).map(({ id, draft }): Publishing =>
      ({ id, type: draft._type, document: draft, previous: existing.get(id)?.published ?? null }))
    await assertNotStopped(events, publishing)
    const now = Date.now()
    const parts = changes.map((c) => applied(c, existing.get(c.id), now))
    try { await db.batch([...parts.flatMap((p) => p.own), ...parts.flatMap((p) => p.last)]) } catch (error) {
      if (!isConstraintError(error, 'draft_json')) throw error
      throw conflict('rev_mismatch', 'Someone changed this content at the same moment, so no documents were written. Run this again')
    }
    for (const p of publishing) await events?.after(p)
  }

  return { importMany, applyAll }
}
