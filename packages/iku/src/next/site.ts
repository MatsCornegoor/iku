import { draftMode } from 'next/headers'
import { revalidateTag, unstable_cache } from 'next/cache'
import { notFound as nextNotFound, permanentRedirect, redirect } from 'next/navigation'
import { pathFor, type ResolvedConfig } from '../core/config.js'
import type { IkuDocuments } from '../index.js'
import type { ContentResult, GroqResult } from '../core/groq-types.js'
import type { GroqParams } from '../core/groq.js'
import { isObject } from '../core/paths.js'
import { FORWARDED } from '../core/plugins.js'
import type { Perspective, QueryOptions } from '../core/query.js'
import { currentUser, type GetCms } from './http.js'

const TAG = 'iku-cms'
export type SiteQuery = QueryOptions & { expand?: string[] }
/**
 * Once types are made, a `type` that is written out has to exist. Any other text is allowed. This starts
 * with `Type`, because TypeScript would otherwise already work it out while building this package.
 */
export type KnownType<Type extends string> = string extends Type ? unknown : [keyof IkuDocuments] extends [never] ? unknown : [Type] extends [keyof IkuDocuments] ? unknown : { type: keyof IkuDocuments | (keyof IkuDocuments)[] }

/** Marks documents, and those inside them, so `editable()` adds its attributes. Only ever done for drafts. */
function markEditable<T>(value: T): T {
  if (Array.isArray(value)) return value.map(markEditable) as T
  if (!isObject(value)) return value
  return { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, markEditable(v)])), ...('_id' in value && '_type' in value && { _editable: true }) } as T
}

/**
 * Called after anything public changed. One tag covers all content on purpose: a document can appear
 * on any page through references and lists, and pages rebuild in milliseconds on their next visit.
 */
export const revalidateContent = () => revalidateTag(TAG, { expire: 0 })

/** One language version of a page, for a language menu or `hreflang`. */
export interface Translation { _id: string; language: string; languageTitle: string; title?: string; path: string | null }

class Nothing extends Error { constructor(readonly answer: unknown) { super('Nothing found') } }
const isNothing = (value: any) => value == null || (Array.isArray(value) ? !value.length : Array.isArray(value.items) && !value.items.length)
/**
 * Cached until something is published, or the site is built again. Empty answers are not kept: visitors can make up
 * addresses without end. `next dev` always reads: commands such as `content:apply` cannot clear its cache.
 */
export function cached<A extends unknown[], T>(read: (...args: A) => Promise<T>, name: string, tags: string[] = []): (...args: A) => Promise<T> {
  // Only an error keeps `unstable_cache` from storing the answer.
  const stored = unstable_cache(async (...args: A) => {
    const answer = await read(...args)
    if (isNothing(answer)) throw new Nothing(answer)
    return answer
  }, [name, process.env.IKU_BUILD ?? ''], { tags: [TAG, ...tags] })
  return (...args) => process.env.NODE_ENV === 'development' ? read(...args) : stored(...args).catch((error) => { if (error instanceof Nothing) return error.answer as T; throw error })
}

export function createSite(getCms: GetCms, config: ResolvedConfig) {
  const cachedQuery = cached(async (options: SiteQuery) => (await getCms()).content.query({ publicOnly: true, ...options }), 'iku-query')

  /** True when a signed-in editor turned on preview. The cookie alone is not enough. */
  async function isPreviewing(): Promise<boolean> {
    return (await draftMode()).isEnabled && (await currentUser(getCms)) !== null
  }
  const cachedGroq = cached(async (query: string, params: GroqParams) => (await (await getCms()).groq(query, params, { publicOnly: true })) ?? null, 'iku-groq')

  /**
   * Published content from the cache, or live drafts while previewing. Takes a GROQ query with
   * parameters, or an object with `type`, `filter`, `order` and so on.
   */
  async function fetchContent<const Query extends string>(query: Query, params?: GroqParams): Promise<GroqResult<Query>>
  async function fetchContent<const Type extends string = string, const Path extends string = never>(options: Omit<SiteQuery, 'type' | 'expand'> & { type?: Type | Type[]; expand?: Path[] } & KnownType<Type>): Promise<{ items: ContentResult<Type, Path>[]; total: number }>
  async function fetchContent(query: string | SiteQuery, params: GroqParams = {}): Promise<any> {
    const preview = await isPreviewing()
    if (typeof query === 'string') {
      return preview ? markEditable(await (await getCms()).groq(query, params, { perspective: 'draft' })) : cachedGroq(query, params)
    }
    if (!preview) return cachedQuery(query)
    const result = await (await getCms()).content.query({ ...query, perspective: 'draft' })
    return { ...result, items: result.items.map(markEditable) }
  }

  const findTranslations = async (id: string, perspective: Perspective): Promise<Translation[]> =>
    (await (await getCms()).content.translationsOf(id, perspective)).map((r) => {
      const document = perspective === 'published' ? r.published! : r.draft
      return { _id: r.id, language: document.language, languageTitle: config.translations?.languages.find((l) => l.id === document.language)?.title ?? document.language, title: document.title, path: pathFor(config, document) }
    })
  const cachedTranslations = cached((id: string) => findTranslations(id, 'published'), 'iku-translations')
  /** Every language version of a document, itself included. Published ones, or drafts too while previewing. */
  const fetchTranslations = async (document: { _id: string }): Promise<Translation[]> =>
    (await isPreviewing()) ? findTranslations(document._id, 'draft') : cachedTranslations(document._id)

  /** Always published content, also while previewing. Called like Sanity's client, whose caching options are not needed here. */
  const client = {
    fetch: <const Query extends string>(query: Query, params: GroqParams = {}, _options?: unknown): Promise<GroqResult<Query>> => cachedGroq(query, params),
  }
  const cachedForward = cached(async (path: string) => (await getCms()).plugins.notFound(path), 'iku-not-found', [FORWARDED])
  /**
   * For a page that finds nothing: `if (!page) return notFound(path)`. Plugins may know where it went, and
   * otherwise it is the `notFound` of Next.js. `path` is the address on the site, decoded.
   */
  async function notFound(path: string): Promise<never> {
    const forward = config.plugins.length ? await cachedForward(`/${path.split('/').filter(Boolean).join('/')}`) : null
    if (forward) (forward.permanent ? permanentRedirect : redirect)(forward.to)
    nextNotFound()
  }
  return { fetchContent, fetchTranslations, isPreviewing, notFound, client }
}
