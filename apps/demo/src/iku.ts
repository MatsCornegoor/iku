import { createIku } from 'iku-cms/next'
import { createSeo } from 'iku-cms/plugins/seo/site'
import config from './iku.config'

const iku = createIku(config)

/** Only import this on the server. */
export const { adminMetadata, adminPage, fetchContent, fetchTranslations, handlers, isPreviewing, notFound } = iku
/** The tags for search engines in each page, and `sitemap.xml` and `robots.txt`. */
export const { metadataFor, robots, sitemap } = createSeo(iku)
