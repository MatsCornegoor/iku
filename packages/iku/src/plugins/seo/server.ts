import { pathFor } from '../../core/config.js'
import type { PluginRoute } from '../../core/plugins.js'
import { imageVersion, originOf, readSitemap, type SitemapEntry } from './address.js'
import { settingsOf } from './index.js'
import { fallbacksOf, seoOf } from './rules.js'

const nothing = () => new Response('Not found', { status: 404 })

/** The same as Next.js makes of `app/sitemap.ts`. Addresses are encoded, so they need no escaping. */
const xml = (entries: SitemapEntry[]) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.map(({ url, lastModified, alternates }) => `<url><loc>${url}</loc>${Object.entries(alternates?.languages ?? {}).map(([language, href]) => `<xhtml:link rel="alternate" hreflang="${language}" href="${href}" />`).join('')}<lastmod>${lastModified}</lastmod></url>`).join('\n')}
</urlset>
`

export const routes: PluginRoute[] = [
  {
    // What did not fit in /sitemap.xml, from 2.xml. `robots.txt` lists these.
    method: 'GET', path: 'sitemap/*', access: 'public',
    handler: async ({ params: [file], content, config, store }) => {
      const part = Number(/^([1-9]\d{0,4})\.xml$/.exec(file)?.[1])
      const origin = originOf()
      // Each one reads thousands of pages, and anyone can ask.
      if (origin && part > 1 && !await store.within('sitemap', 60, 60_000)) return new Response('Try again in a minute', { status: 429 })
      const entries = origin && part > 1 ? await readSitemap(content, config, origin, part - 1) : []
      return entries.length ? new Response(xml(entries), { headers: { 'content-type': 'application/xml' } }) : nothing()
    },
  },
  {
    // The image for sharing, cropped. Next.js asks for it once, and keeps its own smaller copy.
    method: 'GET', path: 'image/*/*', access: 'public',
    handler: async ({ params: [id, version], content, config, store }) => {
      const origin = originOf()
      const { items: [page] } = await content.query({ ids: [id], publicOnly: true, limit: 1 })
      if (!origin || !page || !pathFor(config, page)) return nothing()
      const names = fallbacksOf(config.schema.getDocument(page._type), settingsOf(config).types.find((t) => t.name === page._type))
      const { image } = seoOf(page, null, names, { title: '' })
      if (!image?.asset.url || imageVersion(image) !== version) return nothing()
      // Making one takes some work, and anyone can ask.
      if (!await store.within('image', 120, 60_000)) return new Response('Try again in a minute', { status: 429 })
      // Loaded here, because the command line reads this file too.
      return (await import('./crop.js')).cropped(image, origin)
    },
  },
]
