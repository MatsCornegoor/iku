import { Worker } from 'node:worker_threads'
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
  if (!values) return scope
  const allowed = new Set(values)
  return { ...scope, [key]: scope[key]?.filter((v) => allowed.has(v)) ?? values }
}

/** The nodes inside a node. What a parameter holds is not part of the query, and can be long. */
const inside = (node: object) => ((node as any).type === 'Value' ? [] : Object.values(node))

/** All nodes that pass the test, at any depth. */
function find(tree: unknown, test: (node: any) => boolean): any[] {
  if (Array.isArray(tree)) return tree.flatMap((n) => find(n, test))
  if (tree === null || typeof tree !== 'object') return []
  return [...(test(tree) ? [tree] : []), ...inside(tree).flatMap((n) => find(n, test))]
}

/** Every `*` in the query, with what is known about the documents it needs. */
export function scopesOf(tree: unknown): Scope[] {
  if (Array.isArray(tree)) return tree.flatMap(scopesOf)
  if (tree === null || typeof tree !== 'object') return []
  const node = tree as any
  if (node.type === 'Everything') return [{}]
  if (node.type === 'Filter' && node.base.type === 'Everything') return [scopeOf(node.expr), ...scopesOf(node.expr)]
  return inside(node).flatMap(scopesOf)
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

/** For queries from outside, in characters. Parsing and finding documents still happens on the main thread, so that has to stay small: twice as long a query can take five times as long to parse. */
const MAX_QUERY = 10_000
const MAX_PARAMS = 200_000
/** How many times a query can have `*`. Each one becomes a part of the SQL. */
const MAX_SCOPES = 50
/** Items of lists in parameters, counted every time the query uses them. */
const MAX_ITEMS = 500_000
/** In characters. A few thousand long documents fit in it. */
const MAX_ANSWER = 20_000_000
/** In MB, for the documents and everything a query makes of them. */
const MAX_MEMORY = 512

/**
 * Runs a query where it can be stopped. One step of the evaluator can take forever or fill the
 * memory, such as `match` with many wildcards or a list that doubles, so counting steps is not enough.
 */
function runApart<T>({ dataset, ...query }: { query: string; params: GroqParams; dataset: Json[]; maxSize: number }, maxMs: number, dereference: (ref: { _ref: string }) => Promise<unknown>): Promise<T> {
  let worker: Worker | undefined, timer: NodeJS.Timeout
  return new Promise<T>((resolve, reject) => {
    // Never without limits instead: then one query could still stop the whole site.
    const broken = (error: unknown) => {
      log.error('groq.thread_failed', { error })
      reject(new AppError(500, 'groq_failed', 'The server could not start this GROQ query. The reason is in its log'))
    }
    timer = setTimeout(() => reject(badRequest(`This GROQ query was stopped after ${maxMs / 1000} seconds. Filter on _type, and avoid a \`*[…]\` or a long list inside another`)), maxMs)
    try {
      // As text, because that is faster than copying objects.
      worker = new Worker(new URL('./groq-worker.js', import.meta.url), { workerData: { ...query, documents: JSON.stringify(dataset) }, resourceLimits: { maxOldGenerationSizeMb: MAX_MEMORY } })
    } catch (error) { return broken(error) }
    worker.on('message', ({ id, text, error }) => {
      if (id !== undefined) dereference({ _ref: id }).then((document) => worker!.postMessage({ id, document }), reject)
      else if (text !== undefined) resolve(JSON.parse(text))
      else reject(badRequest(`The GROQ query could not be run. ${error}`))
    })
    worker.on('error', (error: NodeJS.ErrnoException) => (error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? reject(badRequest('This GROQ query was stopped because it uses too much memory. Filter on _type, and select fewer fields')) : broken(error)))
  }).finally(() => { clearTimeout(timer); void worker?.terminate() })
}

/**
 * GROQ, Sanity's query language. SQL selects the documents each `*[…]` can match, by type, id and
 * slug; Sanity's own evaluator does the rest in memory. References are looked up when followed.
 */
export function createGroq({ content, assets }: { content: ContentStore; assets: (ids?: string[]) => Promise<Asset[]> }) {
  return async function groq<T = any>(query: string, params: GroqParams = {}, { perspective = 'published' as Perspective, maxMs, maxSize = MAX_ANSWER, publicOnly, without = [] }: { perspective?: Perspective; /** For queries from outside: limits the time, the memory and the answer. */ maxMs?: number; /** Only with `maxMs`. */ maxSize?: number; /** Leaves out ids with a dot. */ publicOnly?: boolean; /** Types that do not exist for this query, also when it follows a reference. */ without?: string[] } = {}): Promise<T> {
    const start = performance.now()
    if (maxMs && query.length > MAX_QUERY) throw badRequest(`This GROQ query is longer than ${MAX_QUERY.toLocaleString('en')} characters. Use parameters for long values, or split it`)
    if (maxMs && JSON.stringify(params).length > MAX_PARAMS) throw badRequest(`The parameters of this GROQ query are longer than ${MAX_PARAMS.toLocaleString('en')} characters. Ask for fewer at a time`)
    let tree, scopes: Scope[], parameters: string[]
    try {
      tree = parse(query, { params })
      parameters = find(tree, (n) => n.type === 'Parameter').map((n) => n.name as string)
      if (maxMs && find(tree, (n) => n.type === 'Value' && Array.isArray(n.value)).reduce((sum, n) => sum + n.value.length, 0) > MAX_ITEMS) throw badRequest('This GROQ query uses long lists in its parameters too often. Use each of them once, or make them shorter')
      scopes = scopesOf(tree)
    } catch (error) {
      if (error instanceof AppError) throw error
      throw badRequest(`The GROQ query is not valid. ${error instanceof RangeError ? 'It has too many parts inside each other' : (error as Error).message}`)
    }
    const missing = parameters.find((name) => !(name in params))
    if (missing) throw badRequest(`The GROQ query uses $${missing}, which was not given`)
    if (maxMs && scopes.length > MAX_SCOPES) throw badRequest(`This GROQ query has \`*\` more than ${MAX_SCOPES} times. Split it`)

    const scan = async (wanted: Scope[]) => (await content.scan(wanted, perspective, publicOnly)).filter((d) => !without.includes(d._type))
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
      const result = maxMs ? await runApart<T>({ query, params, dataset, maxSize }, maxMs, dereference) : await (await evaluate(tree, { dataset, params, dereference: dereference as any })).get()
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
