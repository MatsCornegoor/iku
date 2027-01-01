import type { HistoryConfig } from './history.js'
import { type Plugin, withPlugins } from './plugins.js'
import { compileSchema, type NamedDefinition, type Schema, SchemaError } from './schema/index.js'
import { resolveTranslations, TRANSLATION_FIELDS, type Translations, type TranslationsConfig, withTranslationFields } from './translations.js'

/** The content model. Shared by the server, the command line and the studio; the studio itself is set up with `createStudio`. */
export interface CmsConfig {
  title: string
  /** Replaces Iku in the top bar, on the login page and in the browser tab. A file in `public`, such as `/logo.svg`, or a full address. */
  logo?: string
  types: NamedDefinition[]
  /** Field paths that get a virtual column and index because sites filter or sort on them. */
  indexedFields?: string[]
  /** URL prefix per document type with public pages; '' means the site root. */
  routes?: Record<string, string>
  /** Gives documents a version per language. */
  translations?: TranslationsConfig
  /** Older versions of documents, to look at and restore. On by default; `false` keeps none. */
  history?: false | HistoryConfig
  /** Whether everyone also enters a code from an email to sign in. By default, that is when `RESEND_API_KEY` and `EMAIL_FROM` are set. */
  twoFactor?: boolean
  /** Features to add, such as `redirects()`. How the studio looks is in `studio.tsx`. */
  plugins?: Plugin[]
}
export interface ResolvedConfig extends Required<Omit<CmsConfig, 'types' | 'translations' | 'history' | 'twoFactor' | 'logo'>> { logo?: string; twoFactor?: boolean; /** Versions kept per document; 0 when history is off. */ history: number; schema: Schema; translations: Translations | null }

export function defineConfig(config: CmsConfig): ResolvedConfig {
  if (config.logo !== undefined && !/^(\/|https?:|data:image\/)/.test(config.logo)) throw new Error(`The logo "${config.logo}" should start with a slash: "/logo.svg" is the file public/logo.svg`)
  const { routes = {}, plugins = [] } = config
  const compile = (some: Plugin[]) => {
    const types = withPlugins(config.types, routes, some)
    const translations = resolveTranslations(config.translations, types)
    return { translations, schema: compileSchema(withTranslationFields(types, translations)) }
  }
  const { translations, schema } = naming(plugins, compile)
  return {
    title: config.title, logo: config.logo, schema, routes, translations, plugins,
    history: config.history === false ? 0 : Math.max(1, Math.trunc(config.history?.versions ?? 50)),
    twoFactor: config.twoFactor,
    indexedFields: [...new Set([...(config.indexedFields ?? []), ...(translations ? TRANSLATION_FIELDS : [])])],
  }
}

/** When the types are wrong since a certain plugin, the error has its name. */
function naming<T>(plugins: Plugin[], compile: (some: Plugin[]) => T): T {
  try { return compile(plugins) } catch (error) {
    if (!(error instanceof SchemaError)) throw error
    const works = (count: number) => { try { compile(plugins.slice(0, count)); return true } catch (e) { return !(e instanceof SchemaError) } }
    const wrong = works(0) && plugins.find((_, i) => !works(i + 1))
    throw wrong ? new Error(`The plugin "${wrong.name}" failed: ${error.message}`, { cause: error }) : error
  }
}

/** The text of a document's slug, whether stored as `{ current }` or as plain text. */
export const slugOf = (document: Record<string, any>): string | undefined => {
  const slug = typeof document.slug === 'string' ? document.slug : document.slug?.current
  return typeof slug === 'string' && slug ? slug : undefined
}

/**
 * Public path of a document, or null when its type has no pages. With the whole config, documents
 * in another than the default language get it in front: `/nl/blog/x`.
 */
export function pathFor(config: Record<string, string> | Pick<ResolvedConfig, 'routes' | 'translations'>, document: Record<string, any>): string | null {
  const { routes, translations } = (typeof config.routes === 'object' ? config : { routes: config, translations: null }) as Pick<ResolvedConfig, 'routes' | 'translations'>
  const prefix = routes[String(document._type)]
  const slug = slugOf(document)
  if (prefix === undefined || !slug) return null
  const language = translations?.types.includes(String(document._type)) && document.language !== translations.defaultLanguage ? document.language : ''
  return `/${[language, prefix, prefix === '' && slug === 'home' ? '' : slug].filter(Boolean).join('/')}`
}
