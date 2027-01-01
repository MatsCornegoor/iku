import { randomUUID } from 'node:crypto'
import type { Row } from '@libsql/client'
import { type AddressOptions, listAddresses } from './addresses.js'
import { slugOf } from './config.js'
import { type Db, isConstraintError } from './db.js'
import { AppError, badRequest, conflict, notFound } from './errors.js'
import { isObject, type Path, pathToString } from './paths.js'
import type { Scope } from './groq.js'
import { compileQuery, type Perspective, type QueryOptions } from './query.js'
import { type Change, historyStatements, listVersions, versionContent } from './history.js'
import { indexColumn } from './migrate.js'
import { SEARCH_VERSION, searchTexts } from './search.js'
import { groupOf, isTranslated, type Translations } from './translations.js'
import { assertMayChange, assertMayPublish, assertMayRemove, type CurrentUser, envelopeSchema, type Marker, type Schema, validateDocument, withoutPrivate } from './schema/index.js'

export type Json = Record<string, any>
export interface DocumentRecord {
  id: string
  type: string
  draft: Json
  published: Json | null
  rev: string
  status: 'draft' | 'published'
  /** True when the draft differs from what is live. */
  hasChanges: boolean
  createdAt: number
  updatedAt: number
  publishedAt: number | null
}
export interface Backlink { sourceId: string; type: string; title: string; paths: string[]; weak: boolean; inPublished: boolean }
export interface ImportedDocument { id: string; draft: Json; published: Json | null; createdAt: number; updatedAt: number; publishedAt?: number }
/** Shape returned to websites: the content plus system fields. */
export type ContentDocument = Json & { _id: string; _type: string; _createdAt: string; _updatedAt: string; _publishedAt: string | null }

/** How much `expand` may add to one answer. */
export interface ExpandLimits { /** Parts in one path. */ depth: number; /** References followed, each time they appear. */ references: number; /** Characters of JSON. */ size: number }
/**
 * For visitors, who choose the paths themselves. A list of 200 posts with their author, categories and
 * related posts stays far below this, while documents that refer to each other multiply with every step.
 */
export const PUBLIC_EXPAND: ExpandLimits = { depth: 6, references: 5000, size: 5_000_000 }
/** The fields that `toContent` adds to each document, roughly. */
const SYSTEM_SIZE = 300

/** A document that goes online. `previous` is what was online until now. */
export interface Publishing { id: string; type: string; document: Json; previous: Json | null; user?: CurrentUser }
export interface PublishEvents {
  /** Gives the reason when it has to be stopped. */
  before: (publishing: Publishing) => Promise<string | undefined>
  after: (publishing: Publishing) => Promise<void>
}

type Who = CurrentUser | string
const idOf = (who: Who | undefined) => typeof who === 'object' ? who.id : who

export const MAX_BYTES = 2_000_000
export const ID = /^(?!drafts\.|versions\.)[A-Za-z0-9_][\w.-]{0,127}$/
/** Starts the `rev` of everything that `applyAll` wrote. Any other change gives a document another `rev`. */
export const APPLIED = 'apply-'
/** `rev` is that of the document it was compared with, or null for a new one. */
export interface AppliedDocument { id: string; draft: Json; rev: string | null; /** Whether the draft changes. */ write: boolean; publish: boolean }
const iso = (time: number) => new Date(time).toISOString()

const toRecord = (row: Row): DocumentRecord => ({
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

/** Finds every `{ _ref }` in a JSON value, whatever the schema says. */
export function extractReferences(value: unknown, path: Path = []): { target: string; path: string; weak: boolean }[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => extractReferences(item, [...path, isObject(item) && typeof item._key === 'string' ? { _key: item._key } : i]))
  }
  if (!isObject(value)) return []
  // These point outside this database.
  if (value._type === 'crossDatasetReference' || value._type === 'globalDocumentReference') return []
  if (typeof value._ref === 'string' && value._ref) return [{ target: value._ref, path: pathToString(path), weak: value._weak === true }]
  return Object.entries(value).flatMap(([key, child]) => extractReferences(child, [...path, key]))
}

export function createContentStore({ db, schema, indexedFields = [], translations = null, history = 0, events }: { db: Db; schema: Schema; indexedFields?: string[]; translations?: Translations | null; /** Versions kept per document. */ history?: number; /** What plugins do around publishing. */ events?: PublishEvents }) {
  /** Every document of a translated type has a language, however it got here. */
  const withLanguage = <T extends Json | null>(document: T): T =>
    document && isTranslated(translations, document._type) && typeof document.language !== 'string' ? { ...document, language: translations!.defaultLanguage } : document

  async function find(id: string): Promise<DocumentRecord | null> {
    const { rows } = await db.execute('SELECT * FROM documents WHERE id = ?', [id])
    return rows[0] ? toRecord(rows[0]) : null
  }
  async function get(id: string): Promise<DocumentRecord> {
    const record = await find(id)
    if (!record) throw notFound()
    return record
  }

  /**
   * Statements that rebuild the references and search texts of a document. They are guarded by the new random
   * `rev`, so they do nothing when the write before them in the same transaction lost a race.
   */
  function derivedStatements(id: string, rev: string, draft: Json, published: Json | null) {
    const merged = new Map<string, { target: string; path: string; weak: boolean; draft: number; published: number }>()
    for (const [source, flag] of [[draft, 'draft'], [published, 'published']] as const) {
      for (const ref of extractReferences(source)) {
        const key = `${ref.target}\n${ref.path}`
        const entry = merged.get(key) ?? { ...ref, draft: 0, published: 0 }
        entry[flag] = 1
        entry.weak &&= ref.weak
        merged.set(key, entry)
      }
    }
    const guard = 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND rev = ?)'
    return [
      { sql: `DELETE FROM doc_refs WHERE source_id = ? AND ${guard}`, args: [id, id, rev] },
      ...[...merged.values()].map((r) => ({
        sql: `INSERT INTO doc_refs (source_id, target_id, field_path, weak, in_draft, in_published) SELECT ?, ?, ?, ?, ?, ? WHERE ${guard}`,
        args: [id, r.target, r.path, r.weak ? 1 : 0, r.draft, r.published, id, rev],
      })),
      ...searchStatements(id, rev, draft, published),
    ]
  }
  /** Also changes when a field becomes `private`, as its text has to go then. */
  const searchVersion = SEARCH_VERSION + schema.documentTypes.flatMap((t) => t.fields.filter((f) => f.private).map((f) => `${t.name}.${f.name}:`)).join('')
  function searchStatements(id: string, rev: string, draft: Json, published: Json | null) {
    const guard = 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND rev = ?)'
    return [
      { sql: `DELETE FROM search_texts WHERE document_id = ? AND ${guard}`, args: [id, id, rev] },
      ...Object.entries({ draft, published }).flatMap(([perspective, document]) => {
        if (!document) return []
        const { title, body } = searchTexts(schema.getDocument(document._type), document, isTranslated(translations, document._type))
        return [{ sql: `INSERT INTO search_texts (document_id, perspective, document_rev, search_title, search_body) SELECT ?, ?, ?, ?, ? WHERE ${guard}`, args: [id, perspective, searchVersion + rev, title, body, id, rev] }]
      }),
    ]
  }

  /** Makes the search texts that are missing or old: from before there were any, after loading a backup, or after a change outside this store. */
  async function refreshSearch(): Promise<number> {
    const { rows } = await db.execute(`SELECT id FROM documents LEFT JOIN search_texts ON document_id = id AND perspective = 'draft' WHERE document_rev IS NOT ? || rev`, [searchVersion])
    for (let i = 0; i < rows.length; i += 50) {
      const records = await getMany(rows.slice(i, i + 50).map((r) => String(r.id)))
      await db.batch([...records.values()].flatMap((r) => searchStatements(r.id, r.rev, r.draft, r.published)))
    }
    return rows.length
  }

  const recorded = (change: Change) => historyStatements(change, history)

  async function lostRace(id: string): Promise<never> {
    const current = await find(id)
    if (!current) throw notFound()
    throw conflict('rev_mismatch', 'This document was changed by someone else', { rev: current.rev })
  }

  /** Throws unless the document may be taken offline or removed. */
  async function assertNotReferenced(id: string, action: 'delete' | 'unpublish'): Promise<never | void> {
    const blocking = (await backlinks(id)).filter((b) => !b.weak && b.sourceId !== id && (action === 'delete' || b.inPublished))
    if (blocking.length) {
      throw conflict('referenced', `Cannot ${action}: used by ${blocking.length === 1 ? `"${blocking[0].title}"` : `${blocking.length} other documents`}`, { backlinks: blocking })
    }
  }

  async function backlinks(id: string): Promise<Backlink[]> {
    const { rows } = await db.execute(
      `SELECT r.source_id, r.field_path, r.weak, r.in_published, d.doc_type,
         coalesce(json_extract(d.draft_json, '$.title'), json_extract(d.draft_json, '$.name'), d.id) AS title
       FROM doc_refs r JOIN documents d ON d.id = r.source_id WHERE r.target_id = ? ORDER BY title, r.field_path`, [id])
    const bySource = new Map<string, Backlink>()
    for (const row of rows) {
      const sourceId = String(row.source_id)
      const link = bySource.get(sourceId) ?? { sourceId, type: String(row.doc_type), title: String(row.title), paths: [], weak: true, inPublished: false }
      link.paths.push(String(row.field_path))
      // One strong or published use is enough to count for the whole document.
      if (!row.weak) link.weak = false
      if (row.in_published) link.inPublished = true
      bySource.set(sourceId, link)
    }
    return [...bySource.values()]
  }

  /** With a whole user, the rules of the schema are held. With an id it is only recorded who did it. */
  const allowed = (type: string, before: Json | null, after: Json, who: Who | undefined) => {
    const root = schema.getDocument(type)
    if (root && typeof who === 'object') assertMayChange(root, before, after, who)
  }

  /** Creates the document when `rev` is null, otherwise updates the draft if `rev` is still current. */
  async function save(id: string, input: unknown, rev: string | null, { user, userId = idOf(user), checkpoint }: { /** Whoever makes this change, who is then held to `readOnly` and `hidden`. */ user?: CurrentUser; /** Only recorded. */ userId?: string; checkpoint?: boolean } = {}): Promise<DocumentRecord> {
    if (!ID.test(id)) throw badRequest('Invalid document id')
    const envelope = envelopeSchema.safeParse(input)
    if (!envelope.success) throw badRequest('Invalid document', envelope.error.issues)
    const draft = withLanguage(envelope.data as Json)
    if (!schema.getDocument(draft._type)) throw badRequest(`Unknown document type "${draft._type}"`)
    const json = JSON.stringify(draft)
    if (Buffer.byteLength(json) > MAX_BYTES) throw new AppError(413, 'too_large', 'This document is larger than 2 MB')

    const now = Date.now()
    const nextRev = randomUUID()
    if (rev === null) {
      allowed(draft._type, null, draft, user)
      const [inserted] = await db.batch([
        { sql: 'INSERT INTO documents (id, draft_json, rev, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING', args: [id, json, nextRev, now, now] },
        ...derivedStatements(id, nextRev, draft, null),
        ...recorded({ id, rev: nextRev, kind: 'edited', content: draft, userId, now }),
      ])
      if (!inserted.rowsAffected) return lostRace(id)
      return get(id)
    }

    const current = await get(id)
    if (current.type !== draft._type) throw badRequest('The type of a document cannot be changed')
    allowed(current.type, current.draft, draft, user)
    const [updated] = await db.batch([
      { sql: 'UPDATE documents SET draft_json = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?', args: [json, nextRev, now, id, rev] },
      ...derivedStatements(id, nextRev, draft, current.published),
      ...(json === JSON.stringify(current.draft) ? [] : recorded({ id, rev: nextRev, kind: 'edited', content: draft, userId, now, before: current, checkpoint })),
    ])
    if (!updated.rowsAffected) return lostRace(id)
    return get(id)
  }

  /** Full check used before publishing: structure, rules, and whether reference targets exist and are live. */
  async function validate(id: string, document: Json, currentUser?: CurrentUser): Promise<Marker[]> {
    const { markers, references } = await validateDocument(schema, document, currentUser)
    const targets = [...new Set(references.map((r) => r.id))]
    if (!targets.length) return markers
    const marks = targets.map(() => '?').join(', ')
    const [docs, assets] = await Promise.all([
      db.execute(`SELECT id, doc_type, status FROM documents WHERE id IN (${marks})`, targets),
      db.execute(`SELECT id FROM media_assets WHERE id IN (${marks})`, targets),
    ])
    const docById = new Map(docs.rows.map((r) => [String(r.id), r]))
    const assetIds = new Set(assets.rows.map((r) => String(r.id)))
    for (const ref of references) {
      const fail = (message: string) => markers.push({ level: 'error', path: ref.path, message })
      if (ref.asset) {
        if (!assetIds.has(ref.id)) fail('This file no longer exists')
        continue
      }
      if (ref.weak || ref.id === id) continue
      const target = docById.get(ref.id)
      if (!target) fail('The referenced document no longer exists')
      else if (!ref.to.includes(String(target.doc_type))) fail(`Cannot reference a document of type "${target.doc_type}" here`)
      else if (target.status !== 'published') fail('The referenced document is not published yet')
    }
    return markers
  }

  /** SQL that is true when another published document has the slug of this one. Null when that does not matter. */
  function slugTaken(id: string, draft: Json): { sql: string; args: unknown[] } | null {
    const slug = slugOf(draft)
    const unique = schema.getDocument(draft._type)?.fields.find((f) => f.name === 'slug')?.type.options.unique
    if (!slug || unique === false) return null
    return {
      sql: `EXISTS (SELECT 1 FROM documents o WHERE o.doc_type = ? AND o.published_slug = ? AND o.id <> ?${unique ? ' AND json_extract(o.published_json, ?) IS ?' : ''})`,
      args: [draft._type, slug, id, ...(unique ? [`$.${unique}`, draft[unique] ?? null] : [])],
    }
  }

  /** Before anything is written, so that it is all or nothing. */
  async function assertNotStopped(list: Publishing[]) {
    for (const publishing of list) {
      const message = await events?.before(publishing)
      if (message) throw new AppError(422, 'validation_failed', list.length > 1 ? `${publishing.id}: ${message}` : message, { markers: [{ level: 'error', path: [], message }] })
    }
  }

  async function publish(id: string, rev: string, currentUser?: CurrentUser): Promise<DocumentRecord> {
    const current = await get(id)
    if (current.rev !== rev) return lostRace(id)
    const root = schema.getDocument(current.type)
    if (root && currentUser) assertMayPublish(root, current.published, current.draft, currentUser)
    const markers = await validate(id, current.draft, currentUser)
    if (markers.some((m) => m.level === 'error')) {
      throw new AppError(422, 'validation_failed', 'Fix the errors in this document before publishing', { markers })
    }
    const publishing = { id, type: current.type, document: current.draft, previous: current.published, user: currentUser }
    await assertNotStopped([publishing])
    const nextRev = randomUUID()
    const now = Date.now()
    const taken = slugTaken(id, current.draft)
    const [updated] = await db.batch([
      // The slug is checked in the same statement, so two documents cannot claim it at once.
      { sql: `UPDATE documents SET published_json = draft_json, published_at = ?, rev = ? WHERE id = ? AND rev = ?${taken ? ` AND NOT ${taken.sql}` : ''}`, args: [now, nextRev, id, rev, ...(taken?.args ?? [])] },
      ...derivedStatements(id, nextRev, current.draft, current.draft),
      ...recorded({ id, rev: nextRev, kind: 'published', content: current.draft, userId: currentUser?.id, now, before: current }),
    ])
    if (!updated.rowsAffected) {
      if ((await get(id)).rev !== rev) return lostRace(id)
      const message = `Another published ${current.type} already uses the slug "${slugOf(current.draft)}"`
      throw new AppError(422, 'validation_failed', message, { markers: [{ level: 'error', path: ['slug'], message }] })
    }
    await events?.after(publishing)
    return get(id)
  }

  async function unpublish(id: string, rev: string, who?: Who): Promise<DocumentRecord> {
    const userId = idOf(who)
    const current = await get(id)
    if (typeof who === 'object') assertMayRemove(schema.getDocument(current.type), current.draft, who)
    await assertNotReferenced(id, 'unpublish')
    const nextRev = randomUUID()
    const [updated] = await db.batch([
      {
        // The condition repeats the check above so a reference added in between still blocks this.
        sql: `UPDATE documents SET published_json = NULL, published_at = NULL, rev = ? WHERE id = ? AND rev = ?
              AND NOT EXISTS (SELECT 1 FROM doc_refs WHERE target_id = ? AND source_id <> ? AND weak = 0 AND in_published = 1)`,
        args: [nextRev, id, rev, id, id],
      },
      ...derivedStatements(id, nextRev, current.draft, null),
      ...recorded({ id, rev: nextRev, kind: 'unpublished', content: current.draft, userId, now: Date.now(), before: current }),
    ])
    if (!updated.rowsAffected) {
      await assertNotReferenced(id, 'unpublish')
      return lostRace(id)
    }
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
      { sql: 'UPDATE documents SET draft_json = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?', args: [JSON.stringify(draft), nextRev, now, id, rev] },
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
      { sql: 'DELETE FROM documents WHERE id = ? AND NOT EXISTS (SELECT 1 FROM doc_refs WHERE target_id = ? AND source_id <> ? AND weak = 0)', args: [id, id, id] },
      { sql: 'DELETE FROM doc_refs WHERE source_id = ? AND NOT EXISTS (SELECT 1 FROM documents WHERE id = ?)', args: [id, id] },
      { sql: 'DELETE FROM search_texts WHERE document_id = ? AND NOT EXISTS (SELECT 1 FROM documents WHERE id = ?)', args: [id, id] },
      // Deleting is final, also for personal data in older versions.
      { sql: 'DELETE FROM document_versions WHERE document_id = ? AND NOT EXISTS (SELECT 1 FROM documents WHERE id = ?)', args: [id, id] },
    ])
    if (!deleted.rowsAffected) {
      await assertNotReferenced(id, 'delete')
      throw notFound()
    }
  }

  async function list(options: QueryOptions): Promise<{ items: DocumentRecord[]; total: number; limit: number; offset: number }> {
    const query = compileQuery(options, indexedFields)
    const [items, count] = await Promise.all([
      db.execute(query.select.sql, query.select.args), db.execute(query.count.sql, query.count.args),
    ])
    return { items: items.rows.map(toRecord), total: Number(count.rows[0].total), limit: query.limit, offset: query.offset }
  }

  async function getMany(ids: string[]): Promise<Map<string, DocumentRecord>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const { rows } = await db.execute(`SELECT * FROM documents WHERE id IN (${unique.map(() => '?').join(', ')})`, unique)
    return new Map(rows.map((r) => [String(r.id), toRecord(r)]))
  }

  /** All language versions in these groups, in the order of the configured languages. */
  async function inGroups(groups: string[], perspective: Perspective = 'draft'): Promise<DocumentRecord[]> {
    if (!translations || !groups.length) return []
    const ids = JSON.stringify(groups)
    const { rows } = await db.execute(
      `SELECT * FROM documents WHERE (id IN (SELECT value FROM json_each(?)) OR ${indexColumn('translationGroup', perspective)} IN (SELECT value FROM json_each(?)))${perspective === 'published' ? ' AND published_json IS NOT NULL' : ''}`, [ids, ids])
    const place = (r: DocumentRecord) => translations.languages.findIndex((l) => l.id === r.draft.language)
    return rows.map(toRecord).filter((r) => isTranslated(translations, r.type)).sort((a, b) => place(a) - place(b))
  }
  /** The document itself and its versions in other languages. Empty when the type has no translations. */
  async function translationsOf(id: string, perspective: Perspective = 'draft'): Promise<DocumentRecord[]> {
    const record = await find(id)
    return record && isTranslated(translations, record.type) ? inGroups([groupOf(id, record.draft)], perspective) : []
  }

  /**
   * Starts a translation as a copy, so the translator can type over it. References move along to
   * documents that already exist in that language. Gives the existing version if there is one.
   * The copy may hold values that this person cannot change: `publish` decides whether those go online.
   */
  async function translate(id: string, language: string, who?: Who): Promise<DocumentRecord> {
    const source = await get(id)
    if (!isTranslated(translations, source.type)) throw badRequest(`Documents of type "${source.type}" have no translations`)
    if (!translations!.languages.some((l) => l.id === language)) throw badRequest(`"${language}" is not one of the languages of this site`)
    const group = groupOf(id, source.draft)
    const existing = async () => (await inGroups([group])).find((r) => r.draft.language === language)
    const found = await existing()
    if (found) return found
    if (typeof who === 'object') assertMayRemove(schema.getDocument(source.type), source.draft, who)

    const targets = [...(await getMany(extractReferences(source.draft).map((r) => r.target))).values()].filter((r) => isTranslated(translations, r.type) && r.draft.language !== language)
    const versions = (await inGroups(targets.map((r) => groupOf(r.id, r.draft)))).filter((r) => r.draft.language === language)
    const moved = new Map(targets.flatMap((r) => { const version = versions.find((v) => groupOf(v.id, v.draft) === groupOf(r.id, r.draft)); return version ? [[r.id, version.id] as const] : [] }))
    const move = (value: unknown): unknown => Array.isArray(value) ? value.map(move) : !isObject(value) ? value
      : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === '_ref' ? moved.get(v as string) ?? v : move(v)]))
    try {
      // The fixed id keeps two people from starting the same translation twice.
      return await save(`${group}-${language}`, { ...(move(source.draft) as Json), language, translationGroup: group }, null, { userId: idOf(who) })
    } catch (error) {
      const other = error instanceof AppError && error.code === 'rev_mismatch' && await existing()
      if (other) return other
      throw error
    }
  }

  /** Writes documents as they are, without validation. For importers. Existing ids are kept unless `replace` is set. */
  async function importMany(documents: ImportedDocument[], { replace = false } = {}): Promise<{ created: string[]; replaced: string[]; skipped: string[] }> {
    const result = { created: [] as string[], replaced: [] as string[], skipped: [] as string[] }
    const existing = await getMany(documents.map((d) => d.id))
    const publishing = !events ? [] : documents.flatMap(({ id, published }) => {
      const before = existing.get(id)
      const document = withLanguage(published)
      if (!document || (before && (!replace || JSON.stringify(before.published) === JSON.stringify(document)))) return []
      return [{ id, type: String(document._type), document, previous: before?.published ?? null }]
    })
    await assertNotStopped(publishing)
    for (let i = 0; i < documents.length; i += 50) {
      await db.batch(documents.slice(i, i + 50).flatMap((d) => {
        if (!ID.test(d.id)) throw badRequest(`Invalid document id "${d.id}"`)
        const known = existing.has(d.id)
        if (known && !replace) { result.skipped.push(d.id); return [] }
        result[known ? 'replaced' : 'created'].push(d.id)
        const rev = randomUUID()
        const published = d.published && JSON.stringify(withLanguage(d.published))
        return [
          {
            sql: `INSERT INTO documents (id, draft_json, published_json, rev, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (id) DO UPDATE SET draft_json = excluded.draft_json, published_json = excluded.published_json, rev = excluded.rev, updated_at = excluded.updated_at, published_at = excluded.published_at`,
            args: [d.id, JSON.stringify(withLanguage(d.draft)), published, rev, d.createdAt, d.updatedAt, d.published ? d.publishedAt ?? d.updatedAt : null],
          },
          ...derivedStatements(d.id, rev, d.draft, d.published),
          ...(known ? recorded({ id: d.id, rev, kind: 'imported', content: withLanguage(d.draft), now: Date.now(), before: existing.get(d.id) }) : []),
        ]
      }))
    }
    for (const p of publishing) await events?.after(p)
    return result
  }

  /**
   * Writes drafts and publishes them in one transaction: all of them, or none. So documents that refer to
   * each other go online together. Like `importMany`, it does not validate, and `readOnly` does not count.
   */
  async function applyAll(changes: AppliedDocument[]): Promise<void> {
    if (!changes.length) return
    const existing = await getMany(changes.map((c) => c.id))
    const publishing = changes.filter((c) => c.publish).map(({ id, draft }): Publishing => ({ id, type: draft._type, document: draft, previous: existing.get(id)?.published ?? null }))
    await assertNotStopped(publishing)
    const now = Date.now()
    /** Breaks off the whole transaction when the condition is true, as a draft cannot be empty. */
    const stopIf = (condition: string, args: unknown[]) => ({ sql: `INSERT INTO documents (id, draft_json, rev, created_at, updated_at) SELECT '${APPLIED}stop', NULL, '', 0, 0 WHERE ${condition}`, args })
    const last: ReturnType<typeof stopIf>[] = []
    const statements = changes.flatMap(({ id, draft, rev, write, publish: goesLive }) => {
      if (!ID.test(id)) throw badRequest(`Invalid document id "${id}"`)
      const before = existing.get(id)
      const json = JSON.stringify(draft)
      let current = rev
      const next = () => (current = `${APPLIED}${randomUUID()}`)
      const own: { sql: string; args: unknown[] }[] = []
      if (write) {
        const old = current
        const to = next()
        own.push(
          old === null
            ? { sql: 'INSERT INTO documents (id, draft_json, rev, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING', args: [id, json, to, now, now] }
            : { sql: 'UPDATE documents SET draft_json = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?', args: [json, to, now, id, old] },
          ...derivedStatements(id, to, draft, before?.published ?? null),
          ...recorded({ id, rev: to, kind: 'imported', content: draft, now, before }),
        )
      }
      if (goesLive) {
        const old = current
        const to = next()
        own.push(
          { sql: 'UPDATE documents SET published_json = draft_json, published_at = ?, rev = ? WHERE id = ? AND rev = ?', args: [now, to, id, old] },
          ...derivedStatements(id, to, draft, draft),
          ...recorded({ id, rev: to, kind: 'published', content: draft, now, before }),
        )
        // Only at the end, so that two documents can trade slugs.
        const taken = slugTaken(id, draft)
        if (taken) last.push(stopIf(taken.sql, taken.args))
      }
      return [...own, stopIf('NOT EXISTS (SELECT 1 FROM documents WHERE id = ? AND rev = ?)', [id, current])]
    })
    try { await db.batch([...statements, ...last]) } catch (error) {
      if (!isConstraintError(error, 'draft_json')) throw error
      throw conflict('rev_mismatch', 'Someone changed this content at the same moment, so no documents were written. Run this again')
    }
    for (const p of publishing) await events?.after(p)
  }

  const toContent = (record: DocumentRecord, perspective: Perspective): ContentDocument => ({
    ...withoutPrivate(schema.getDocument(record.type), perspective === 'published' ? record.published! : record.draft),
    _id: record.id, _type: record.type, _createdAt: iso(record.createdAt), // When a draft was last touched is nobody's business outside the studio.
    _updatedAt: iso(perspective === 'published' ? record.publishedAt ?? record.updatedAt : record.updatedAt), _publishedAt: record.publishedAt === null ? null : iso(record.publishedAt),
  })

  /**
   * Query for websites. `expand` replaces references at the given paths with their documents
   * (arrays are walked through, so `sections.author` works). Image and file assets always get a URL.
   * With `limits`, a request that expands to more than that is refused before it is put together.
   */
  async function query({ limits, ...options }: QueryOptions & { expand?: string[]; limits?: ExpandLimits }): Promise<{ items: ContentDocument[]; total: number }> {
    const perspective = options.perspective ?? 'published'
    const paths = (options.expand ?? []).map((path) => path.split('.'))
    if (limits && paths.some((path) => path.length > limits.depth)) throw badRequest(`A path in "expand" can have at most ${limits.depth} parts`)
    // Otherwise the answers would tell what is in a field that is not in them.
    const closed = new Set((options.type === undefined ? schema.documentTypes : [options.type].flat().map(schema.getDocument)).flatMap((t) => t?.fields.filter((f) => f.private).map((f) => f.name) ?? []))
    for (const field of [...Object.keys(options.filter ?? {}), ...(options.order ?? []).map((o) => o.field)]) if (closed.has(field.split(/[.[]/)[0])) throw badRequest(`"${field}" is private, so a query cannot use it`)
    const { items, total } = await list(options)
    const documents = items.map((record) => toContent(record, perspective))
    const used = { references: 0, size: 0 }
    const use = (kind: keyof typeof used, amount: number) => {
      used[kind] += amount
      if (limits && used[kind] > limits[kind]) throw badRequest('This "expand" gives too much at once. Use a lower "limit", or fewer and shorter paths')
    }

    /** What is not shown does not count either: that would tell visitors how large it is. */
    const open = (id: string, type: string) => !!schema.getDocument(type)?.publicApi && !(options.publicOnly && id.includes('.'))

    // Parents before children, so `author.employer` finds the author already expanded.
    for (const path of paths.sort((a, b) => a.length - b.length)) {
      const slots: Slot[] = []
      // Every place counts: a document that appears twice is one object here, but is written out twice.
      for (const doc of documents) for (const slot of referencesAt(doc, path)) { use('references', 1); slots.push(slot) }
      if (limits) {
        const sizes = await publishedSizes(slots.map((s) => s.ref._ref), open)
        for (const slot of slots) use('size', sizes.get(slot.ref._ref) ?? 0)
      }
      const targets = await getMany(slots.map((s) => s.ref._ref))
      for (const slot of slots) {
        const target = targets.get(slot.ref._ref)
        const visible = target && (perspective === 'draft' || (target.published && open(target.id, target.type)))
        slot.replace(visible ? { ...toContent(target, perspective), ...(slot.ref._key && { _key: slot.ref._key }) } : null)
      }
    }
    await resolveAssets(documents, paths.length ? (size) => use('size', size) : undefined)
    return { items: documents, total }
  }

  /** How long published documents are, without reading them. */
  async function publishedSizes(ids: string[], open: (id: string, type: string) => boolean): Promise<Map<string, number>> {
    const { rows } = await db.execute('SELECT id, doc_type, length(published_json) AS size FROM documents WHERE published_json IS NOT NULL AND id IN (SELECT value FROM json_each(?))', [JSON.stringify([...new Set(ids)])])
    return new Map(rows.filter((r) => open(String(r.id), String(r.doc_type))).map((r) => [String(r.id), Number(r.size) + SYSTEM_SIZE]))
  }

  /** Documents that fit at least one of the scopes, as websites see them, in a fixed order. */
  async function scan(scopes: Scope[], perspective: Perspective, publicOnly = false): Promise<ContentDocument[]> {
    if (!scopes.length) return []
    const args: unknown[] = []
    const oneOf = (column: string, values: string[]) => { args.push(JSON.stringify(values)); return `${column} IN (SELECT value FROM json_each(?))` }
    const conditions = scopes.map(({ types, ids, slugs }) => [
      ...(types ? [oneOf('doc_type', types)] : []), ...(ids ? [oneOf('id', ids)] : []), ...(slugs ? [oneOf(perspective === 'published' ? 'published_slug' : 'slug', slugs)] : []),
    ].join(' AND ') || '1')
    const { rows } = await db.execute(`SELECT * FROM documents WHERE (${conditions.map((c) => `(${c})`).join(' OR ')})${perspective === 'published' ? ' AND published_json IS NOT NULL' : ''}${publicOnly ? ` AND instr(id, '.') = 0` : ''} ORDER BY id`, args)
    return rows.map((row) => ({ ...toContent(toRecord(row), perspective), _rev: String(row.rev) }))
  }

  async function resolveAssets(value: unknown, use?: (size: number) => void): Promise<void> {
    const holders: Json[] = []
    const walk = (node: unknown) => {
      if (Array.isArray(node)) node.forEach(walk)
      else if (isObject(node)) {
        if (isObject(node.asset) && typeof node.asset._ref === 'string') holders.push(node)
        Object.values(node).forEach(walk)
      }
    }
    walk(value)
    const ids = [...new Set(holders.map((h) => h.asset._ref as string))]
    if (!ids.length) return
    const { rows } = await db.execute(`SELECT * FROM media_assets WHERE id IN (${ids.map(() => '?').join(', ')})`, ids)
    const assets = new Map(rows.map((r) => [String(r.id), r]))
    if (use) {
      const sizes = new Map(rows.map((r) => [String(r.id), JSON.stringify([r.public_url, r.mime_type]).length + String(r.meta_json ?? '').length]))
      for (const holder of holders) use(sizes.get(holder.asset._ref) ?? 0)
    }
    for (const holder of holders) {
      const row = assets.get(holder.asset._ref)
      if (row) holder.asset = { ...holder.asset, url: row.public_url, mimeType: row.mime_type, size: row.size_bytes, ...JSON.parse(String(row.meta_json ?? '{}')) }
    }
  }

  const versions = (id: string) => listVersions(db, id)
  const version = (id: string, versionId: number) => versionContent(db, id, versionId)
  const addresses = (options: AddressOptions) => listAddresses(db, translations, options)

  return { events, refreshSearch, versions, version, restore, importMany, applyAll, translate, translationsOf, find, get, getMany, save, validate, publish, unpublish, discard, remove, list, query, scan, backlinks, addresses }
}
export type ContentStore = ReturnType<typeof createContentStore>

interface Slot { ref: Json; replace: (value: unknown) => void }
/** One at a time, so that counting them can stop halfway. */
function* referencesAt(root: Json, path: string[]): Generator<Slot> {
  const [head, ...rest] = path
  const child = root?.[head]
  function* visit(value: unknown, replace: (v: unknown) => void): Generator<Slot> {
    if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* visit(item, (v) => { value[i] = v })
    else if (!isObject(value)) return
    else if (rest.length) yield* referencesAt(value, rest)
    else if (typeof value._ref === 'string') yield { ref: value, replace }
  }
  yield* visit(child, (v) => { root[head] = v })
}
