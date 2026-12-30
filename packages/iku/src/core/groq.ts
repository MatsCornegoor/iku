import { evaluate, parse } from 'groq-js'
import type { Asset } from './media-store.js'
import { type ContentStore, extractReferences, type Json } from './content-store.js'
import { AppError, badRequest } from './errors.js'
import { log } from './log.js'
import type { Perspective } from './query.js'

export type GroqParams = Record<string, unknown>
/** Which documents one `*[…]` in a query can match at most. An absent key means no limit. */
export interface Scope { types?: string[]; ids?: string[]; slugs?: string[] }

/** Values that are known before any document is read. Parameters are already filled in by the parser. */
function constants(node: any): string[] | undefined {
  if (node?.type === 'Group') return constants(node.base)
  const values = node?.type === 'Value' ? [node.value].flat()
    : node?.type === 'Array' ? node.elements.map((e: any) => (!e.isSplat && e.value.type === 'Value' ? e.value.value : undefined)) : [undefined]
  return values.every((v: unknown) => typeof v === 'string') ? values : undefined
}

/** Reads limits from the parts of a filter that must all be true. Anything else is left to the evaluator. */
function scopeOf(node: any, scope: Scope = {}): Scope {
  if (node.type === 'Group') return scopeOf(node.base, scope)
  if (node.type === 'And') return scopeOf(node.right, scopeOf(node.left, scope))
  if (node.type !== 'OpCall' || (node.op !== '==' && node.op !== 'in')) return scope
  const [field, value] = node.op === '==' && node.left.type === 'Value' ? [node.right, node.left] : [node.left, node.right]
  if (field.type !== 'AccessAttribute') return scope
  const key = field.base === undefined ? ({ _type: 'types', _id: 'ids' } as const)[field.name as string]
    : field.name === 'current' && field.base.type === 'AccessAttribute' && field.base.name === 'slug' && !field.base.base ? 'slugs' as const : undefined
  const values = key && constants(value)
  // `_type == ["a"]` is never true, but loading a little too much is harmless.
  return values ? { ...scope, [key]: scope[key]?.filter((v) => values.includes(v)) ?? values } : scope
}

/** All nodes that pass the test, at any depth. */
function find(tree: unknown, test: (node: any) => boolean): any[] {
  if (Array.isArray(tree)) return tree.flatMap((n) => find(n, test))
  if (tree === null || typeof tree !== 'object') return []
  return [...(test(tree) ? [tree] : []), ...Object.values(tree).flatMap((n) => find(n, test))]
}

/** Every `*` in the query, with what is known about the documents it needs. */
export function scopesOf(tree: unknown): Scope[] {
  if (Array.isArray(tree)) return tree.flatMap(scopesOf)
  if (tree === null || typeof tree !== 'object') return []
  const node = tree as any
  if (node.type === 'Everything') return [{}]
  if (node.type === 'Filter' && node.base.type === 'Everything') return [scopeOf(node.expr), ...scopesOf(node.expr)]
  return Object.values(node).flatMap(scopesOf)
}

const ASSET_TYPES = ['sanity.imageAsset', 'sanity.fileAsset']
/** Files look the way they do in Sanity, so that `image.asset->url` and its dimensions work. */
const assetDocument = ({ id, url, mimeType, size, meta, createdAt }: Asset): Json => {
  const { filename, width, height, title, alt, description, credit, tags } = meta
  const created = new Date(createdAt).toISOString()
  return {
    _id: id, _type: mimeType.startsWith('image/') ? ASSET_TYPES[0] : ASSET_TYPES[1], _createdAt: created, _updatedAt: created,
    url, mimeType, size, originalFilename: filename, extension: url.split('.').pop(), ...(title && { title }), ...(alt && { altText: alt }), ...(description && { description }), ...(credit && { creditLine: credit }), ...(tags?.length && { tags }),
    ...(width && height && { metadata: { dimensions: { _type: 'sanity.imageDimensions', width, height, aspectRatio: width / height } } }),
  }
}

/**
 * GROQ, Sanity's query language. SQL selects the documents each `*[…]` can match, by type, id and
 * slug; Sanity's own evaluator does the rest in memory. References are looked up when followed.
 */
/** Stops a query that takes too long. The evaluator cannot be interrupted, but it walks through this list all the time. */
function withDeadline(dataset: Json[], maxMs: number): Json[] {
  const end = performance.now() + maxMs
  return new Proxy(dataset, {
    get(target, key, receiver) {
      if (performance.now() > end) throw badRequest(`This GROQ query was stopped after ${maxMs / 1000} seconds. Filter on _type, and avoid a \`*[…]\` inside another`)
      return Reflect.get(target, key, receiver)
    },
  })
}

export function createGroq({ content, assets }: { content: ContentStore; assets: (ids?: string[]) => Promise<Asset[]> }) {
  return async function groq<T = any>(query: string, params: GroqParams = {}, { perspective = 'published' as Perspective, maxMs, publicOnly, without = [] }: { perspective?: Perspective; maxMs?: number; /** Leaves out ids with a dot. */ publicOnly?: boolean; /** Types that do not exist for this query, also when it follows a reference. */ without?: string[] } = {}): Promise<T> {
    const start = performance.now()
    let tree
    try { tree = parse(query, { params }) } catch (error) {
      throw badRequest(`The GROQ query is not valid. ${(error as Error).message}`)
    }
    const parameters = find(tree, (n) => n.type === 'Parameter').map((n) => n.name as string)
    const missing = parameters.find((name) => !(name in params))
    if (missing) throw badRequest(`The GROQ query uses $${missing}, which was not given`)

    const scan = async (wanted: Scope[]) => (await content.scan(wanted, perspective, publicOnly)).filter((d) => !without.includes(d._type))
    const scopes = scopesOf(tree)
    const wantsAssets = scopes.some((s) => (s.types ? s.types.some((t) => ASSET_TYPES.includes(t)) : !s.ids && !s.slugs))
    const [documents, files] = await Promise.all([scan(scopes), wantsAssets ? assets() : []])
    let latest: Json[] = [...documents, ...files.map(assetDocument)]
    /** Null for references that lead nowhere. */
    const known = new Map<string, Json | null>(latest.map((d) => [d._id, d]))
    const load = async (ids: string[]) => {
      const [found, media] = await Promise.all([scan([{ ids }]), assets(ids)])
      for (const id of ids) known.set(id, null)
      latest = [...found, ...media.map(assetDocument)]
      for (const d of latest) known.set(d._id, d)
    }
    // The evaluator follows references one by one. Fetching them per level first keeps that to a few
    // queries, whatever the number of documents. A query cannot go deeper than its number of arrows.
    for (let depth = find(tree, (n) => n.type === 'Deref').length; depth > 0; depth--) {
      const ids = [...new Set(extractReferences(latest).map((r) => r.target))].filter((id) => !known.has(id))
      if (!ids.length) break
      await load(ids)
    }
    const dereference = async ({ _ref: id }: { _ref: string }) => {
      if (typeof id !== 'string') return null
      if (!known.has(id)) await load([id])
      return known.get(id)
    }
    // Copied, because `known` may grow while the query runs. Every `*` still applies its own filter.
    const dataset = [...known.values()].filter((d) => d !== null)
    try {
      const result = await (await evaluate(tree, { dataset: maxMs ? withDeadline(dataset, maxMs) : dataset, params, dereference: dereference as any })).get()
      log.debug('groq', { ms: Math.round(performance.now() - start), documents: dataset.length })
      return result
    } catch (error) {
      if (error instanceof AppError) throw error
      if (error instanceof Error && error.name !== 'LibsqlError') throw badRequest(`The GROQ query could not be run. ${error.message}`)
      throw error
    }
  }
}
export type Groq = ReturnType<typeof createGroq>
