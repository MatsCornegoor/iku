/** What is kept next to each document, and written in the same transaction: its references, search texts and versions. */
import { type Change, historyStatements } from '../history.js'
import { isObject, type Path, pathToString } from '../paths.js'
import { SEARCH_VERSION, searchTexts } from '../search.js'
import { isTranslated } from '../translations.js'
import type { Reader } from './read.js'
import type { Json, Setup, Statement } from './types.js'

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

/** Each reference once, with whether it is in the draft and in the published version. */
function mergedReferences(draft: Json, published: Json | null) {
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
  return [...merged.values()]
}

const GUARD = 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND rev = ?)'
const INSERT_REFERENCE = `INSERT INTO doc_refs (source_id, target_id, field_path, weak, in_draft, in_published) SELECT ?, ?, ?, ?, ?, ? WHERE ${GUARD}`
const INSERT_SEARCH = 'INSERT INTO search_texts (document_id, perspective, document_rev, search_title, search_body)'
  + ` SELECT ?, ?, ?, ?, ? WHERE ${GUARD}`

export type Derived = ReturnType<typeof createDerived>
export function createDerived({ db, schema, translations, history }: Setup, { getMany }: Reader) {
  /**
   * Statements that rebuild the references and search texts of a document. They are guarded by the new random
   * `rev`, so they do nothing when the write before them in the same transaction lost a race.
   */
  function derivedStatements(id: string, rev: string, draft: Json, published: Json | null): Statement[] {
    return [
      { sql: `DELETE FROM doc_refs WHERE source_id = ? AND ${GUARD}`, args: [id, id, rev] },
      ...mergedReferences(draft, published).map((r) => ({
        sql: INSERT_REFERENCE, args: [id, r.target, r.path, r.weak ? 1 : 0, r.draft, r.published, id, rev],
      })),
      ...searchStatements(id, rev, draft, published),
    ]
  }

  const privateFields = schema.documentTypes.flatMap((t) => t.fields.filter((f) => f.private).map((f) => `${t.name}.${f.name}:`))
  /** Also changes when a field becomes `private`, as its text has to go then. */
  const searchVersion = SEARCH_VERSION + privateFields.join('')
  function searchStatements(id: string, rev: string, draft: Json, published: Json | null): Statement[] {
    return [
      { sql: `DELETE FROM search_texts WHERE document_id = ? AND ${GUARD}`, args: [id, id, rev] },
      ...Object.entries({ draft, published }).flatMap(([perspective, document]) => {
        if (!document) return []
        const { title, body } = searchTexts(schema.getDocument(document._type), document, isTranslated(translations, document._type))
        return [{ sql: INSERT_SEARCH, args: [id, perspective, searchVersion + rev, title, body, id, rev] }]
      }),
    ]
  }

  /**
   * Makes the search texts that are missing or old: from before there were any, after loading a backup, or after
   * a change outside this store.
   */
  async function refreshSearch(): Promise<number> {
    const { rows } = await db.execute(
      `SELECT id FROM documents LEFT JOIN search_texts ON document_id = id AND perspective = 'draft' WHERE document_rev IS NOT ? || rev`,
      [searchVersion])
    for (let i = 0; i < rows.length; i += 50) {
      const records = await getMany(rows.slice(i, i + 50).map((r) => String(r.id)))
      await db.batch([...records.values()].flatMap((r) => searchStatements(r.id, r.rev, r.draft, r.published)))
    }
    return rows.length
  }

  const recorded = (change: Change) => historyStatements(change, history)

  return { derivedStatements, recorded, refreshSearch }
}
