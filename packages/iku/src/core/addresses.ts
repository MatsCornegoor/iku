import type { Row } from '@libsql/client'
import type { Db } from './db.js'
import { indexColumn } from './migrate.js'
import type { Translations } from './translations.js'

/** Just enough of a published document to make its address. `group` is the same for all its languages. */
export interface Address { _id: string; _type: string; slug: string; language?: string; group: string; publishedAt: number }
export interface AddressOptions {
  types: string[]
  limit?: number
  offset?: number
  /** Only these documents and their versions in other languages. */
  groups?: string[]
}

/**
 * The published documents that search engines may know, in a fixed order. It reads a few values of each, so that a
 * site with many pages does not have to load them all.
 */
export async function listAddresses(db: Db, translations: Translations | null, { types, limit = 1000, offset = 0, groups }: AddressOptions): Promise<{ items: Address[]; total: number }> {
  const [language, group] = translations ? [indexColumn('language', 'published'), indexColumn('translationGroup', 'published')] : ['NULL', 'NULL']
  const args: unknown[] = [JSON.stringify(types)]
  // Documents with a dot in their id are never public. `noIndex` is a field of the plugin `seo()`.
  let where = `published_json IS NOT NULL AND doc_type IN (SELECT value FROM json_each(?)) AND instr(id, '.') = 0
    AND typeof(published_slug) = 'text' AND published_slug <> '' AND json_extract(published_json, '$.seo.noIndex') IS NOT 1`
  if (groups) {
    const ids = JSON.stringify(groups)
    where += ` AND (id IN (SELECT value FROM json_each(?))${translations ? ` OR ${group} IN (SELECT value FROM json_each(?))` : ''})`
    args.push(ids, ...(translations ? [ids] : []))
  }
  const [rows, count] = await Promise.all([
    db.execute(`SELECT id, doc_type, published_slug, published_at, ${language} AS lang, coalesce(${group}, id) AS grp FROM documents WHERE ${where} ORDER BY id LIMIT ? OFFSET ?`, [...args, limit, offset]),
    db.execute(`SELECT count(*) AS total FROM documents WHERE ${where}`, args),
  ])
  const item = (r: Row): Address => ({ _id: String(r.id), _type: String(r.doc_type), slug: String(r.published_slug), ...(r.lang !== null && { language: String(r.lang) }), group: String(r.grp), publishedAt: Number(r.published_at) })
  return { items: rows.rows.map(item), total: Number(count.rows[0].total) }
}
