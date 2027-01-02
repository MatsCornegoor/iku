/** Changes to the draft of one document, and removing it. */
import { randomUUID } from 'node:crypto'
import { AppError, badRequest, notFound } from '../errors.js'
import { versionContent } from '../history.js'
import { assertMayChange, assertMayRemove, type CurrentUser, envelopeSchema } from '../schema/index.js'
import { isTranslated, type Translations } from '../translations.js'
import type { Derived } from './derived.js'
import type { Reader } from './read.js'
import type { DocumentRecord, Json, Setup, Who } from './types.js'

export const MAX_BYTES = 2_000_000
/** In characters. Also in `ID`. */
export const MAX_ID = 128
export const ID = /^(?!drafts\.|versions\.)[A-Za-z0-9_][\w.-]{0,127}$/

export const INSERT_DRAFT = 'INSERT INTO documents (id, draft_json, rev, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING'
export const UPDATE_DRAFT = 'UPDATE documents SET draft_json = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?'
const GONE = 'NOT EXISTS (SELECT 1 FROM documents WHERE id = ?)'

export const idOf = (who: Who | undefined) => typeof who === 'object' ? who.id : who

/** Every document of a translated type has a language, however it got here. */
export const withLanguage = <T extends Json | null>(translations: Translations | null, document: T): T =>
  document && isTranslated(translations, document._type) && typeof document.language !== 'string'
    ? { ...document, language: translations!.defaultLanguage } : document

export interface SaveOptions {
  /** Whoever makes this change, who is then held to `readOnly` and `hidden`. */
  user?: CurrentUser
  /** Only recorded. */
  userId?: string
  checkpoint?: boolean
}

export type Drafts = ReturnType<typeof createDrafts>
export function createDrafts(
  { db, schema, translations }: Setup, { get, lostRace, assertNotReferenced }: Reader, { derivedStatements, recorded }: Derived,
) {
  const allowed = (type: string, before: Json | null, after: Json, who: Who | undefined) => {
    const root = schema.getDocument(type)
    if (root && typeof who === 'object') assertMayChange(root, before, after, who)
  }

  /** Creates the document when `rev` is null, otherwise updates the draft if `rev` is still current. */
  async function save(
    id: string, input: unknown, rev: string | null, { user, userId = idOf(user), checkpoint }: SaveOptions = {},
  ): Promise<DocumentRecord> {
    if (!ID.test(id)) throw badRequest('Invalid document id')
    const envelope = envelopeSchema.safeParse(input)
    if (!envelope.success) throw badRequest('Invalid document', envelope.error.issues)
    const draft = withLanguage(translations, envelope.data as Json)
    if (!schema.getDocument(draft._type)) throw badRequest(`Unknown document type "${draft._type}"`)
    const json = JSON.stringify(draft)
    if (Buffer.byteLength(json) > MAX_BYTES) throw new AppError(413, 'too_large', 'This document is larger than 2 MB')

    const now = Date.now()
    const nextRev = randomUUID()
    const change = { id, rev: nextRev, kind: 'edited' as const, content: draft, userId, now }
    if (rev === null) {
      allowed(draft._type, null, draft, user)
      const [inserted] = await db.batch([
        { sql: INSERT_DRAFT, args: [id, json, nextRev, now, now] },
        ...derivedStatements(id, nextRev, draft, null),
        ...recorded(change),
      ])
      if (!inserted.rowsAffected) return lostRace(id)
      return get(id)
    }

    const current = await get(id)
    if (current.type !== draft._type) throw badRequest('The type of a document cannot be changed')
    allowed(current.type, current.draft, draft, user)
    const [updated] = await db.batch([
      { sql: UPDATE_DRAFT, args: [json, nextRev, now, id, rev] },
      ...derivedStatements(id, nextRev, draft, current.published),
      ...(json === JSON.stringify(current.draft) ? [] : recorded({ ...change, before: current, checkpoint })),
    ])
    if (!updated.rowsAffected) return lostRace(id)
    return get(id)
  }

  /** Resets the draft to the live version. */
  async function discard(id: string, rev: string, who?: Who): Promise<DocumentRecord> {
    const userId = idOf(who)
    const current = await get(id)
    if (!current.published) throw badRequest('This document has never been published')
    allowed(current.type, current.draft, current.published, who)
    const nextRev = randomUUID()
    const [updated] = await db.batch([
      { sql: 'UPDATE documents SET draft_json = published_json, rev = ?, updated_at = ? WHERE id = ? AND rev = ?', args: [nextRev, Date.now(), id, rev] },
      ...derivedStatements(id, nextRev, current.published, current.published),
      ...recorded({ id, rev: nextRev, kind: 'discarded', content: current.published, userId, now: Date.now(), before: current }),
    ])
    if (!updated.rowsAffected) return lostRace(id)
    return get(id)
  }

  /** Puts an older version back as the draft. What is live does not change. */
  async function restore(id: string, versionId: number, rev: string, who?: Who): Promise<DocumentRecord> {
    const userId = idOf(who)
    const current = await get(id)
    const { language, translationGroup } = current.draft
    const old = await versionContent(db, id, versionId)
    // Which translation this is was not part of the text.
    const draft = isTranslated(translations, current.type) ? { ...old, language, translationGroup } : old
    allowed(current.type, current.draft, draft, who)
    const nextRev = randomUUID()
    const now = Date.now()
    const [updated] = await db.batch([
      { sql: UPDATE_DRAFT, args: [JSON.stringify(draft), nextRev, now, id, rev] },
      ...derivedStatements(id, nextRev, draft, current.published),
      ...recorded({ id, rev: nextRev, kind: 'restored', content: draft, userId, now, before: current }),
    ])
    if (!updated.rowsAffected) return lostRace(id)
    return get(id)
  }

  async function remove(id: string, who?: Who): Promise<void> {
    const { type, draft } = await get(id)
    if (typeof who === 'object') assertMayRemove(schema.getDocument(type), draft, who)
    await assertNotReferenced(id, 'delete')
    const [deleted] = await db.batch([
      {
        sql: 'DELETE FROM documents WHERE id = ? AND NOT EXISTS (SELECT 1 FROM doc_refs WHERE target_id = ? AND source_id <> ? AND weak = 0)',
        args: [id, id, id],
      },
      { sql: `DELETE FROM doc_refs WHERE source_id = ? AND ${GONE}`, args: [id, id] },
      { sql: `DELETE FROM search_texts WHERE document_id = ? AND ${GONE}`, args: [id, id] },
      // Deleting is final, also for personal data in older versions.
      { sql: `DELETE FROM document_versions WHERE document_id = ? AND ${GONE}`, args: [id, id] },
    ])
    if (!deleted.rowsAffected) {
      await assertNotReferenced(id, 'delete')
      throw notFound()
    }
  }

  return { save, discard, restore, remove }
}
