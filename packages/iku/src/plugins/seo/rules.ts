/** What a page looks like in search results and when it is shared. The site and the preview in the studio both use this. */
import type { ImageValue } from '../../core/image.js'
import type { SchemaType } from '../../core/schema/index.js'
import type { SeoType } from './index.js'

type Names = Omit<SeoType, 'name'>
type Content = Record<string, any>
export interface Site { title: string; description?: string }
export interface Result {
  title: string
  description?: string
  image?: ImageValue
  noIndex: boolean
  /** Where the description comes from. */
  described?: 'own' | 'page' | 'site'
  /** Whether the page has a title, apart from the name of the site. */
  titled: boolean
}

/** The shape of a shared image. */
export const SHARED = { width: 1200, height: 630 }
/** About what Google shows. */
export const FITS = { title: 60, description: 160 }

const NAMES = { title: ['title', 'name', 'heading'], description: ['description', 'excerpt', 'summary', 'intro', 'subtitle'] }
/** The fields that are used while the search fields are empty. Private ones never are. */
export function fallbacksOf(type: SchemaType | undefined, chosen: Names = {}): Names {
  const open = type?.fields.filter((f) => !f.private) ?? []
  const text = (names: string[]) => names.find((name) => open.some((f) => f.name === name && ['string', 'text'].includes(f.type.kind)))
  return {
    title: chosen.title ?? text(NAMES.title),
    description: chosen.description ?? text(NAMES.description),
    image: chosen.image ?? open.find(({ type: t }) => t.kind === 'image' || (t.kind === 'array' && t.of.length > 0 && t.of.every((m) => m.kind === 'image')))?.name,
  }
}

const textOf = (value: unknown) => (typeof value === 'string' && value.replace(/\s+/g, ' ').trim()) || undefined
const imageOf = (value: unknown): ImageValue | undefined => [value].flat().find((image: any) => image?.asset) as ImageValue | undefined
const read = (document: Content, name?: string) => (name ? document[name] : undefined)

/** The name and description of the whole site, from its settings. */
export const siteOf = (title: string, settings: Content | null | undefined, names: Names): Site =>
  ({ title: textOf(read(settings ?? {}, names.title)) ?? title, description: textOf(read(settings ?? {}, names.description)) })

/** `path` is the address on the site. The front page only has the name of the site as its title. */
export function seoOf(document: Content, path: string | null, names: Names, site: Site): Result {
  const own = document.seo ?? {}
  const front = path === '/' || path === `/${document.language}`
  const title = textOf(read(document, names.title))
  const described = ([['own', own.description], ['page', read(document, names.description)], ['site', site.description]] as const).map(([from, value]) => [from, textOf(value)] as const).find(([, value]) => value)
  return {
    title: textOf(own.title) ?? [...new Set([!front && title, site.title])].filter(Boolean).join(' | '),
    titled: !!(textOf(own.title) || title),
    description: described?.[1], described: described?.[0],
    image: imageOf(own.image) ?? imageOf(read(document, names.image)),
    noIndex: own.noIndex === true,
  }
}

/** Other sites do not show these. */
export const canShare = (mimeType: unknown) => typeof mimeType !== 'string' || !/svg|icon|heic|tiff/.test(mimeType)

/** What could be better, in the words of the preview. `mimeType` is that of the image, once it is known. */
export function hintsOf({ title, titled, description, described, image, noIndex }: Result, mimeType?: string): string[] {
  const long = (text: string | undefined, max: number, name: string) => (text && text.length > max ? [`The ${name} has ${text.length} characters. About ${max} fit, so the end may be cut off.`] : [])
  return [
    ...(noIndex ? [] : [
      ...(titled ? long(title, FITS.title, 'title') : ['Give this page a title.']),
      ...(described === 'site' ? ['This is the description of the whole site. One for this page tells people more.']
        : description ? long(description, FITS.description, 'description') : ['There is no description yet. Search engines will pick a piece of the page.']),
    ]),
    ...(!image ? ['There is no image yet. When shared, the page shows only text.'] : canShare(mimeType) ? [] : ['This kind of image does not show when shared. Use a JPG or PNG.']),
  ]
}
