/** Addresses for the sitemap and the tags in a page. Only for the server. */
import { createHash } from 'node:crypto'
import type { Address } from '../../core/addresses.js'
import { pathFor, type ResolvedConfig } from '../../core/config.js'
import type { ImageValue } from '../../core/image.js'

/** Addresses in one file. 50,000 is allowed, but with their translations that is too large for some hosts. */
export const PART = 10_000
export const IMAGE = '/api/cms/plugins/seo/image'
export const SITEMAP = '/api/cms/plugins/seo/sitemap'

/** Where the site is, from SITE_URL. Never from the request: visitors can send any Host header, and the answer is kept. */
export function originOf(): string | undefined {
  const url = URL.parse(process.env.SITE_URL?.trim() || (process.env.NODE_ENV === 'development' ? `http://localhost:${process.env.PORT || 3000}` : ''))
  return url && /^https?:$/.test(url.protocol) ? url.origin : undefined
}

export const fullAddress = (origin: string, path: string) => origin + path.split('/').map(encodeURIComponent).join('/')

/** Types with pages that are not kept out of the public API. */
export const publicTypes = ({ routes, schema }: ResolvedConfig) => Object.keys(routes).filter((type) => schema.getDocument(type)?.publicApi)

export interface SitemapEntry { url: string; lastModified: string; alternates?: { languages: Record<string, string> } }
type Content = { addresses: (options: { types: string[]; limit?: number; offset?: number; groups?: string[] }) => Promise<{ items: Address[]; total: number }> }

/** Full addresses per language, when there is more than one. */
export function languagesOf(config: ResolvedConfig, origin: string, versions: Address[]): Record<string, string> | undefined {
  const order = config.translations?.languages.map((l) => l.id) ?? []
  const known = versions.filter((v) => v.language && order.includes(v.language)).sort((a, b) => order.indexOf(a.language!) - order.indexOf(b.language!))
  return known.length > 1 ? Object.fromEntries(known.map((v) => [v.language!, fullAddress(origin, pathFor(config, v)!)])) : undefined
}

/** One part of the sitemap, counted from 0. */
export async function readSitemap(content: Content, config: ResolvedConfig, origin: string, part = 0): Promise<SitemapEntry[]> {
  const types = publicTypes(config)
  const { items } = await content.addresses({ types, limit: PART, offset: part * PART })
  // The other languages of a page can be in another part.
  const groups = new Map<string, Address[]>()
  if (config.translations && items.length) {
    const { items: versions } = await content.addresses({ types, limit: PART * config.translations.languages.length, groups: [...new Set(items.map((i) => i.group))] })
    for (const v of versions) groups.set(v.group, [...(groups.get(v.group) ?? []), v])
  }
  return items.map((item) => {
    const languages = languagesOf(config, origin, groups.get(item.group) ?? [])
    return { url: fullAddress(origin, pathFor(config, item)!), lastModified: new Date(item.publishedAt).toISOString(), ...(languages && { alternates: { languages } }) }
  })
}

/** Changes when the image or its crop does, so that browsers and other sites can keep the old one. */
export const imageVersion = ({ asset, crop, hotspot }: ImageValue) => createHash('sha256').update(JSON.stringify([asset?._ref, crop, hotspot])).digest('hex').slice(0, 16)
