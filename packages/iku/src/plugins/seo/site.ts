import type { Metadata, MetadataRoute } from 'next'
import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { getImageProps } from 'next/image'
import { pathFor, type ResolvedConfig } from '../../core/config.js'
import type { ContentDocument } from '../../core/content-store.js'
import { type ImageValue, imageSize } from '../../core/image.js'
import { log } from '../../core/log.js'
import type { GetCms } from '../../next/http.js'
import { resizable } from '../../next/image.js'
import { cached } from '../../next/site.js'
import { fullAddress, IMAGE, imageVersion, languagesOf, originOf, PART, publicTypes, readSitemap, SITEMAP } from './address.js'
import { settingsOf } from './index.js'
import { canShare, fallbacksOf, seoOf, SHARED, siteOf } from './rules.js'

/** What `createIku` gives. */
export interface SeoSource {
  config: ResolvedConfig
  getCms: GetCms
  fetchContent: (options: any) => Promise<{ items: ContentDocument[] }>
}

/** The image as other sites get it: made smaller by Next.js, and cropped when an editor did that. */
function sharedImage(id: string, image: ImageValue, origin: string) {
  const { url, mimeType, size: bytes } = image.asset
  if (!url || !canShare(mimeType)) return undefined
  const size = imageSize(image)
  const alt = [image.alt, image.asset.alt].find((text) => typeof text === 'string' && text)
  const full = (address: string) => new URL(address, origin).href
  if (!size || !resizable(url, bytes)) return { url: full(url), ...size, alt }
  const cropped = !!(image.crop || image.hotspot)
  // Half the width, as `src` is the one for sharp screens.
  const { props: { src } } = getImageProps({ src: cropped ? `${IMAGE}/${encodeURIComponent(id)}/${imageVersion(image)}` : url, alt: '', width: SHARED.width / 2, height: SHARED.height / 2 })
  const width = Math.min(SHARED.width, size.width)
  return { url: full(src), ...(cropped ? SHARED : { width, height: Math.round((width * size.height) / size.width) }), alt }
}

/**
 * Add this to `iku.ts`: `export const { metadataFor, sitemap, robots } = createSeo(iku)`, where `iku` is what
 * `createIku(config)` gives.
 */
export function createSeo({ config, getCms, fetchContent }: SeoSource) {
  const { types, settings } = settingsOf(config)
  const content = async () => (await getCms()).content
  // The same cache as for pages, so that these follow when something is published.
  const cachedPart = cached(async (origin: string) => readSitemap(await content(), config, origin), 'iku-seo-sitemap')
  const cachedTotal = cached(async () => (await (await content()).addresses({ types: publicTypes(config), limit: 0 })).total, 'iku-seo-total')
  const cachedVersions = cached(async (group: string) => (await (await content()).addresses({ types: publicTypes(config), groups: [group] })).items, 'iku-seo-versions')

  /** For `generateMetadata`: the title, description, address, languages and image of a page. The document only needs its `_id`. */
  async function metadataFor(document: { _id: string } | null | undefined): Promise<Metadata> {
    if (!document) return {}
    if (!document._id) throw new Error('metadataFor needs the _id of the document. Ask for it in your query')
    // Read again, because a query of the site may have left out what is needed here.
    const { items: [page] } = await fetchContent({ ids: [document._id], limit: 1 })
    if (!page) return {}
    const origin = originOf()
    const language = typeof page.language === 'string' ? page.language : undefined
    const about = settings ? (await fetchContent({ type: settings, language, limit: 1 })).items[0] : undefined
    const site = siteOf(config.title, about, fallbacksOf(config.schema.getDocument(settings ?? '')))
    const path = pathFor(config, page)
    const names = fallbacksOf(config.schema.getDocument(page._type), types.find((t) => t.name === page._type))
    const { title, description, image, noIndex } = seoOf(page, path, names, site)
    const url = origin && path ? fullAddress(origin, path) : undefined
    const shared = origin && image && sharedImage(page._id, image, origin)
    const languages = origin && !noIndex && config.translations?.types.includes(page._type) ? languagesOf(config, origin, await cachedVersions(page.translationGroup ?? page._id)) : undefined
    return {
      // `absolute`, so that a template in a layout does not add the name of the site again.
      title: { absolute: title }, description,
      ...(url && !noIndex && { alternates: { canonical: url, languages } }),
      openGraph: { type: 'website', title, description, url, siteName: site.title, ...(shared && { images: [shared] }) },
      ...(noIndex && { robots: { index: false } }),
    }
  }

  /** For `app/sitemap.ts`: `export { sitemap as default } from '@/iku'`. */
  async function sitemap(): Promise<MetadataRoute.Sitemap> {
    // Made when someone asks, as a build may have no database and another SITE_URL.
    await connection()
    const origin = originOf()
    if (!origin) {
      log.warn('seo.no_site_url', { message: 'There is no sitemap, because SITE_URL is not set to the full address of the site' })
      return notFound()
    }
    return cachedPart(origin)
  }

  /** For `app/robots.ts`: `export { robots as default } from '@/iku'`. It tells search engines where the sitemap is, also the next parts of a large one. */
  async function robots(): Promise<MetadataRoute.Robots> {
    await connection()
    const origin = originOf()
    const more = origin ? Math.ceil(await cachedTotal() / PART) - 1 : 0
    return {
      rules: { userAgent: '*', allow: '/' },
      ...(origin && { sitemap: [`${origin}/sitemap.xml`, ...Array.from({ length: Math.max(0, more) }, (_, i) => `${origin}${SITEMAP}/${i + 2}.xml`)] }),
    }
  }

  return { metadataFor, sitemap, robots }
}
