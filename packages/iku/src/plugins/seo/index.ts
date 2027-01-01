import type { ResolvedConfig } from '../../core/config.js'
import { definePlugin, type Plugin } from '../../core/plugins.js'
import type { DocumentDefinition, FieldDefinition } from '../../core/schema/index.js'

export const TYPE = 'seo'
const TITLE = 'Search and sharing'

/** Which fields of a type are used while its own search fields are empty. Without these, they are found by their name. */
export interface SeoType { name: string; title?: string; description?: string; image?: string }
export interface SeoOptions {
  /** The document types that get the fields, such as `['page', 'post']`. Or `{ name: 'event', description: 'teaser' }`, to say what is used while they are empty. */
  types?: (string | SeoType)[]
  /** The type of the document with the name and description of the whole site, such as `siteSettings`. Otherwise the name is the `title` of the config. */
  settings?: string
}
export interface SeoSettings { types: SeoType[]; settings?: string }
interface SeoPlugin extends Plugin { seo: SeoSettings }

const fields: FieldDefinition[] = [
  { name: 'title', type: 'string', title: 'Title for search engines', description: 'Empty: the title of the page, with the name of the site.' },
  { name: 'description', type: 'text', rows: 3, description: 'One or two sentences that make people want to open this page.' },
  { name: 'image', type: 'image', title: 'Image for sharing', description: 'Empty: the main image of the page, if it has one. 1200 × 630 works best.', options: { hotspot: true } },
  { name: 'noIndex', type: 'boolean', title: 'Keep out of search engines', description: 'The page stays online for everyone who has the link.' },
]

/** One field `seo` at the end, behind a tab when the type has tabs. */
function withFields(type: DocumentDefinition, chosen: SeoType): DocumentDefinition {
  if (type.type !== 'document') throw new Error(`"${type.name}" is not a document type`)
  if (type.fields.some((f) => f.name === TYPE)) throw new Error(`"${type.name}" already has a field "${TYPE}". Remove that one: the plugin adds it`)
  for (const key of ['title', 'description', 'image'] as const) {
    const field = type.fields.find((f) => f.name === chosen[key])
    if (chosen[key] && !field) throw new Error(`"${type.name}" has no field "${chosen[key]}" to use as the ${key}`)
    if (field?.private) throw new Error(`"${type.name}.${field.name}" is private, so it cannot be the ${key}`)
  }
  const { groups } = type
  return {
    ...type,
    ...(groups && !groups.some((g) => g.name === TYPE) && { groups: [...groups, { name: TYPE, title: TITLE }] }),
    fields: [...type.fields, { name: TYPE, type: TYPE, title: TITLE, ...(groups ? { group: TYPE } : { options: { collapsible: true, collapsed: true } }) } as FieldDefinition],
  }
}

/** A sitemap, search fields with a preview for editors, and the tags in each page. What the site needs is in `iku-cms/plugins/seo/site`. */
export const seo = definePlugin((options: SeoOptions | void): SeoPlugin => {
  const settings: SeoSettings = { settings: options?.settings, types: (options?.types ?? []).map((type) => (typeof type === 'string' ? { name: type } : type)) }
  return {
    name: 'seo', seo: settings,
    types: ({ types, routes }) => {
      if (!Object.keys(routes).length) throw new Error('add `routes` to the config, which say where pages live')
      if (settings.settings && !types.some((t) => t.name === settings.settings && t.type === 'document')) throw new Error(`there is no document type "${settings.settings}" for \`settings\``)
      return settings.types.length ? [{ name: TYPE, type: 'object', title: TITLE, fields }] : []
    },
    adjust: Object.fromEntries(settings.types.map((chosen) => [chosen.name, (type: DocumentDefinition) => withFields(type, chosen)])),
    // `browser` in package.json leaves this file out too: bundlers follow the import, and next/og does not build for browsers.
    server: () => (typeof window === 'undefined' ? import('./server.js') : {}),
    studio: async () => (typeof window === 'undefined' ? {} : (await import('./studio.js')).studio(settings)),
  }
})

/** What was given to `seo()` in the config. */
export function settingsOf(config: Pick<ResolvedConfig, 'plugins'>): SeoSettings {
  const plugin = config.plugins.find((p) => p.name === 'seo') as SeoPlugin | undefined
  if (!plugin?.seo) throw new Error('Add seo() from iku-cms/plugins/seo to `plugins` in iku.config.ts')
  return plugin.seo
}
