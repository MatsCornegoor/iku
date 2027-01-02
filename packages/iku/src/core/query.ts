import { badRequest } from './errors.js'
import { indexColumn } from './migrate.js'
import { wordsOf } from './search.js'
import type { Filter, FilterOperators, Scalar } from './schema/types.js'

export type Perspective = 'draft' | 'published'
export interface QueryOptions {
  type?: string | string[]
  perspective?: Perspective
  filter?: Filter
  /** Only these documents. */
  ids?: string[]
  /** Only documents in this language, and those of types without translations. */
  language?: string
  /** Documents with all of these words, or parts of words, in their text. The best matches come first, unless `order` is given. */
  search?: string
  /** Only documents that reference this id. */
  references?: string
  /** Only what is not on the website as it is here: drafts, and changes to published documents. */
  unpublished?: boolean
  /** Leaves out documents with a dot in their id. As in Sanity, those are never public. */
  publicOnly?: boolean
  order?: { field: string; direction?: 'asc' | 'desc' }[]
  limit?: number
  offset?: number
}

const SYSTEM: Record<string, string> = {
  _id: 'id', _type: 'doc_type', _createdAt: 'created_at', _updatedAt: 'updated_at', _publishedAt: 'published_at', _status: 'status',
}
const FIELD_PATH = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[\d+\])*$/
const OPERATORS: Record<string, string> = { gt: '>', gte: '>=', lt: '<', lte: '<=' }
const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`

/** The field of the document that a reference is in, however deep: `sections` for `sections[_key=="a"].author`. */
const TOP_FIELD = `substr(field_path, 1, instr(replace(field_path, '[', '.') || '.', '.') - 1)`

/**
 * Compiles a query to SQL. Field paths and values are always bound as parameters.
 * References in `privateFields`, each written as `type.field`, do not count.
 */
export function compileQuery(options: QueryOptions, indexedFields: string[] = [], privateFields: string[] = []) {
  const perspective = options.perspective ?? 'published'
  const json = `${perspective}_json`
  const where: string[] = []
  const args: unknown[] = []

  const column = (field: string): string => {
    if (field === '_updatedAt' && perspective === 'published') return SYSTEM._publishedAt
    if (Object.hasOwn(SYSTEM, field)) return SYSTEM[field]
    if (!FIELD_PATH.test(field)) throw badRequest(`Invalid field path "${field}"`)
    if (field === 'slug' || field === 'slug.current') return perspective === 'published' ? 'published_slug' : 'slug'
    if (indexedFields.includes(field)) return indexColumn(field, perspective)
    args.push(`$.${field}`)
    return `json_extract(${json}, ?)`
  }
  const bind = (sql: (col: string) => string, field: string, ...values: unknown[]) => {
    where.push(sql(column(field)))
    // Dates are stored as numbers but shown as text.
    args.push(...values.map((v) => (field.endsWith('At') && SYSTEM[field] && typeof v === 'string' ? Date.parse(v) : v)))
  }

  if (perspective === 'published') where.push('published_json IS NOT NULL')
  if (options.unpublished) where.push('(published_json IS NULL OR published_json <> draft_json)')
  if (options.publicOnly) where.push(`instr(id, '.') = 0`)
  if (options.type !== undefined) {
    const types = [options.type].flat()
    where.push(`doc_type IN (${types.map(() => '?').join(', ')})`)
    args.push(...types)
  }

  // Anyone may ask the public API, so what one request can cost is limited there.
  if (options.publicOnly && Object.keys(options.filter ?? {}).length > 10) throw badRequest('Use at most 10 fields in a filter')
  for (const [field, condition] of Object.entries(options.filter ?? {})) {
    const operators: FilterOperators = condition !== null && typeof condition === 'object' ? condition : { eq: condition as Scalar }
    for (const [name, value] of Object.entries(operators)) {
      if (value === undefined) continue
      if (name === 'eq') bind((c) => `${c} IS ?`, field, value)
      else if (name === 'ne') bind((c) => `${c} IS NOT ?`, field, value)
      else if (OPERATORS[name]) bind((c) => `${c} ${OPERATORS[name]} ?`, field, value)
      else if (name === 'match') bind((c) => `${c} LIKE ? ESCAPE '\\'`, field, likePattern(String(value)))
      else if (name === 'defined') bind((c) => `${c} IS ${value ? 'NOT ' : ''}NULL`, field)
      else if (name === 'in' && Array.isArray(value)) {
        if (value.length) bind((c) => `${c} IN (${value.map(() => '?').join(', ')})`, field, ...value)
        else where.push('0')
      } else if (name === 'contains') {
        if (SYSTEM[field] || !FIELD_PATH.test(field)) throw badRequest(`"contains" cannot be used on "${field}"`)
        // Matches plain values, and references by their target id.
        where.push(`EXISTS (SELECT 1 FROM json_each(${json}, ?) AS item WHERE
          CASE WHEN item.type = 'object' THEN json_extract(item.value, '$._ref') ELSE item.value END = ?)`)
        args.push(`$.${field}`, value)
      } else throw badRequest(`Unknown filter operator "${name}"`)
    }
  }

  if (options.language) {
    where.push(`coalesce(${column('language')}, ?) = ?`)
    args.push(options.language, options.language)
  }
  if (options.ids) {
    where.push('id IN (SELECT value FROM json_each(?))')
    args.push(JSON.stringify(options.ids))
  }
  if (options.references) {
    const open = privateFields.length ? ` AND NOT EXISTS (SELECT 1 FROM documents AS source
      WHERE source.id = source_id AND source.doc_type || '.' || ${TOP_FIELD} IN (SELECT value FROM json_each(?)))` : ''
    where.push(`id IN (SELECT source_id FROM doc_refs WHERE target_id = ? AND in_${perspective} = 1${open})`)
    args.push(options.references, ...(open ? [JSON.stringify(privateFields)] : []))
  }
  const words = wordsOf(options.search, options.publicOnly ? 3 : 8)
  for (const word of words) {
    where.push('instr(search_body, ?) > 0')
    args.push(word)
  }
  const from = words.length ? `documents JOIN search_texts ON document_id = id AND perspective = '${perspective}'` : 'documents'

  const condition = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const count = { sql: `SELECT count(*) AS total FROM ${from} ${condition}`, args: [...args] }

  const order = options.order?.length ? options.order : [{ field: '_updatedAt', direction: 'desc' as const }]
  // Without table statistics SQLite prefers an index that matches the sort order over one that matches
  // the filter. A unary plus keeps the sort out of index selection, so an indexed filter wins.
  const filtersOnIndex = Object.keys(options.filter ?? {}).some((f) => f === 'slug' || f === 'slug.current' || indexedFields.includes(f))
  // In the title counts most, and the start of a word more than the middle of one.
  const best = !words.length || options.order?.length ? [] : [`(${words.map((word) => {
    args.push(word, ` ${word}`, ` ${word}`)
    return '(instr(search_title, ?) > 0) * 4 + (instr(search_title, ?) > 0) * 2 + (instr(search_body, ?) > 0)'
  }).join(' + ')}) DESC`]
  const orderBy = order.map(({ field, direction }) =>
    `${filtersOnIndex && !(field in options.filter!) ? '+' : ''}${column(field)} ${direction === 'desc' ? 'DESC' : 'ASC'}`)
  const limit = clamp(options.limit, 1, 200, 50)
  const offset = clamp(options.offset, 0, Number.MAX_SAFE_INTEGER, 0)
  return {
    // `id` breaks ties so that pages never overlap.
    select: { sql: `SELECT documents.* FROM ${from} ${condition} ORDER BY ${[...best, ...orderBy].join(', ')}, id LIMIT ? OFFSET ?`, args: [...args, limit, offset] },
    count, limit, offset,
  }
}

const clamp = (value: number | undefined, min: number, max: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value as number))) : fallback
