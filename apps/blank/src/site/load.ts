import { cache } from 'react'
import type { ContentResult } from 'iku-cms'
import { fetchContent } from '@/iku'
import config from '@/iku.config'

/** References in a page that are replaced by the document itself. Add the path of a new one here: the types follow. */
const expand = ['sections.button.page'] as const
export type Page = ContentResult<'page', (typeof expand)[number]>

/** Empty while the site has one language. That one is then 'en', for browsers: change it if the texts are in another. */
export const languages = config.translations?.languages ?? []
const defaultLanguage = config.translations?.defaultLanguage ?? 'en'
export const frontPage = (language: string) => (language === defaultLanguage ? '/' : `/${language}`)

const find = cache(async (address: string) => {
  // Other languages than the default one come first in the address: /nl/about.
  const [first, ...rest] = address.split('/')
  const translated = first !== defaultLanguage && languages.some((l) => l.id === first)
  const language = translated ? first : defaultLanguage
  const path = translated ? rest.join('/') : address
  // Other types with an address of their own go here, such as `if (path.startsWith('blog/')) …`.
  // The front page has the slug "home", and is only at /.
  if (path === 'home') return { language }
  const { items: [page] } = await fetchContent({ type: 'page', language, filter: { slug: path || 'home' }, limit: 1, expand: [...expand] })
  return { language, document: page }
})
/** The language of an address, and what is there. The layout and the page share one answer. */
export const loadAddress = (slug: string[] = []) => find(slug.map(decodeURIComponent).join('/'))

export const loadSettings = cache(async (language: string) =>
  (await fetchContent({ type: 'siteSettings', language, limit: 1, expand: ['navigation.page'] })).items[0])
