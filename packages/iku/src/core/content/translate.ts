/** The versions of a document in other languages. */
import { createHash } from 'node:crypto'
import { AppError, badRequest } from '../errors.js'
import { indexColumn } from '../migrate.js'
import { isObject } from '../paths.js'
import type { Perspective } from '../query.js'
import { assertMayRemove } from '../schema/index.js'
import { groupOf, isTranslated } from '../translations.js'
import { extractReferences } from './derived.js'
import { type Drafts, idOf, MAX_ID } from './drafts.js'
import { type Reader, toRecord } from './read.js'
import type { DocumentRecord, Json, Setup, Who } from './types.js'

/** Always the same for a group and a language, so that two people cannot start the same translation twice. */
function translationId(group: string, language: string): string {
  const id = `${group}-${language}`
  if (id.length <= MAX_ID) return id
  // A document with a dot in its id is not public, so the dot may not get lost.
  const end = `${group.includes('.') ? '.' : '-'}${createHash('sha256').update(group).digest('hex').slice(0, 16)}-${language}`
  return group.slice(0, MAX_ID - end.length) + end
}

export function createTranslator({ db, schema, translations }: Setup, { find, get, getMany }: Reader, { save }: Drafts) {
  /** All language versions in these groups, in the order of the configured languages. */
  async function inGroups(groups: string[], perspective: Perspective = 'draft'): Promise<DocumentRecord[]> {
    if (!translations || !groups.length) return []
    const ids = JSON.stringify(groups)
    const group = indexColumn('translationGroup', perspective)
    const online = perspective === 'published' ? ' AND published_json IS NOT NULL' : ''
    const { rows } = await db.execute(
      `SELECT * FROM documents WHERE (id IN (SELECT value FROM json_each(?)) OR ${group} IN (SELECT value FROM json_each(?)))${online}`, [ids, ids])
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

    const records = await getMany(extractReferences(source.draft).map((r) => r.target))
    const targets = [...records.values()].filter((r) => isTranslated(translations, r.type) && r.draft.language !== language)
    const versions = (await inGroups(targets.map((r) => groupOf(r.id, r.draft)))).filter((r) => r.draft.language === language)
    const moved = new Map(targets.flatMap((r) => {
      const version = versions.find((v) => groupOf(v.id, v.draft) === groupOf(r.id, r.draft))
      return version ? [[r.id, version.id] as const] : []
    }))
    const move = (value: unknown): unknown => Array.isArray(value) ? value.map(move) : !isObject(value) ? value
      : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === '_ref' ? moved.get(v as string) ?? v : move(v)]))
    try {
      const copy = { ...(move(source.draft) as Json), language, translationGroup: group }
      return await save(translationId(group, language), copy, null, { userId: idOf(who) })
    } catch (error) {
      const other = error instanceof AppError && error.code === 'rev_mismatch' && await existing()
      if (other) return other
      throw error
    }
  }

  return { translate, translationsOf }
}
