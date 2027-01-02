/** Content as websites see it: without private fields, and with system fields. */
import { badRequest } from '../errors.js'
import type { Scope } from '../groq.js'
import type { Perspective, QueryOptions } from '../query.js'
import { withoutPrivate } from '../schema/index.js'
import { counter, type ExpandLimits, publishedSizes, referencesAt, resolveAssets, type Slot } from './expand.js'
import { type Reader, toRecord } from './read.js'
import type { ContentDocument, DocumentRecord, Setup } from './types.js'

const iso = (time: number) => new Date(time).toISOString()

export function createQueries({ db, schema }: Setup, { getMany, list }: Reader) {
  const toContent = (record: DocumentRecord, perspective: Perspective): ContentDocument => ({
    ...withoutPrivate(schema.getDocument(record.type), perspective === 'published' ? record.published! : record.draft),
    _id: record.id,
    _type: record.type,
    _createdAt: iso(record.createdAt),
    // When a draft was last touched is nobody's business outside the studio.
    _updatedAt: iso(perspective === 'published' ? record.publishedAt ?? record.updatedAt : record.updatedAt),
    _publishedAt: record.publishedAt === null ? null : iso(record.publishedAt),
  })

  const privateFields = schema.documentTypes.flatMap((t) => t.fields.filter((f) => f.private).map((f) => `${t.name}.${f.name}`))

  /** Otherwise the answers would tell what is in a field that is not in them. */
  function assertNotPrivate({ type, filter, order }: QueryOptions) {
    const types = type === undefined ? schema.documentTypes : [type].flat().map(schema.getDocument)
    const closed = new Set(types.flatMap((t) => t?.fields.filter((f) => f.private).map((f) => f.name) ?? []))
    for (const field of [...Object.keys(filter ?? {}), ...(order ?? []).map((o) => o.field)]) {
      if (closed.has(field.split(/[.[]/)[0])) throw badRequest(`"${field}" is private, so a query cannot use it`)
    }
  }

  /**
   * Query for websites. `expand` replaces references at the given paths with their documents
   * (arrays are walked through, so `sections.author` works). Image and file assets always get a URL.
   * With `limits`, a request that expands to more than that is refused before it is put together.
   */
  async function query(
    { limits, ...options }: QueryOptions & { expand?: string[]; limits?: ExpandLimits },
  ): Promise<{ items: ContentDocument[]; total: number }> {
    const perspective = options.perspective ?? 'published'
    const paths = (options.expand ?? []).map((path) => path.split('.'))
    if (limits && paths.some((path) => path.length > limits.depth)) {
      throw badRequest(`A path in "expand" can have at most ${limits.depth} parts`)
    }
    assertNotPrivate(options)
    const { items, total } = await list(options, privateFields)
    const documents = items.map((record) => toContent(record, perspective))
    const use = counter(limits)
    /** What is not shown does not count either: that would tell visitors how large it is. */
    const open = (id: string, type: string) => !!schema.getDocument(type)?.publicApi && !(options.publicOnly && id.includes('.'))

    // Parents before children, so `author.employer` finds the author already expanded.
    for (const path of paths.sort((a, b) => a.length - b.length)) {
      const slots: Slot[] = []
      // Every place counts: a document that appears twice is one object here, but is written out twice.
      for (const doc of documents) for (const slot of referencesAt(doc, path)) { use('references', 1); slots.push(slot) }
      if (limits) {
        const sizes = await publishedSizes(db, slots.map((s) => s.ref._ref), open)
        for (const slot of slots) use('size', sizes.get(slot.ref._ref) ?? 0)
      }
      const targets = await getMany(slots.map((s) => s.ref._ref))
      for (const slot of slots) {
        const target = targets.get(slot.ref._ref)
        const visible = target && (perspective === 'draft' || (target.published && open(target.id, target.type)))
        slot.replace(visible ? { ...toContent(target, perspective), ...(slot.ref._key && { _key: slot.ref._key }) } : null)
      }
    }
    await resolveAssets(db, documents, paths.length ? (size) => use('size', size) : undefined)
    return { items: documents, total }
  }

  /** Documents that fit at least one of the scopes, as websites see them, in a fixed order. */
  async function scan(scopes: Scope[], perspective: Perspective, publicOnly = false): Promise<ContentDocument[]> {
    if (!scopes.length) return []
    const args: unknown[] = []
    const oneOf = (column: string, values: string[]) => { args.push(JSON.stringify(values)); return `${column} IN (SELECT value FROM json_each(?))` }
    const conditions = scopes.map(({ types, ids, slugs }) => [
      ...(types ? [oneOf('doc_type', types)] : []),
      ...(ids ? [oneOf('id', ids)] : []),
      ...(slugs ? [oneOf(perspective === 'published' ? 'published_slug' : 'slug', slugs)] : []),
    ].join(' AND ') || '1')
    const scope = conditions.map((c) => `(${c})`).join(' OR ')
    const online = perspective === 'published' ? ' AND published_json IS NOT NULL' : ''
    const visible = publicOnly ? ` AND instr(id, '.') = 0` : ''
    const { rows } = await db.execute(`SELECT * FROM documents WHERE (${scope})${online}${visible} ORDER BY id`, args)
    return rows.map((row) => ({ ...toContent(toRecord(row), perspective), _rev: String(row.rev) }))
  }

  return { query, scan }
}
