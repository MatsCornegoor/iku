/** Content model and helpers. Works in the browser, on the server and in config files. */
export { type CmsConfig, defineConfig, pathFor, type ResolvedConfig, slugOf } from './core/config.js'
export { definePlugin, type Forward, type Plugin, type PluginEvents, type PluginRoute, type PluginServer, type PublishEvent } from './core/plugins.js'
export type { PluginStore, StoredItem } from './core/plugin-store.js'
export type { Language, Translations, TranslationsConfig } from './core/translations.js'
export type { DocumentVersion, HistoryConfig } from './core/history.js'
export { editable } from './core/editing.js'
export * from './core/schema/index.js'
export { type Path, randomKey } from './core/paths.js'
export { slugify } from './core/preview.js'
export { type CroppedArea, imageCrop, type ImageCrop, type ImageHotspot, type ImageValue } from './core/image.js'
export type { ContentDocument, DocumentRecord } from './core/content-store.js'
export type { QueryOptions } from './core/query.js'
export type { ContentResult, Expanded, FileData, GroqResult, Reference } from './core/groq-types.js'
export type { GroqParams } from './core/groq.js'

/** Marks a text as GROQ, for editors and type generators. It returns the text itself. */
export const defineQuery = <const Query extends string>(query: Query): Query => query
export const groq = (strings: TemplateStringsArray, ...values: unknown[]): string => String.raw({ raw: strings.raw }, ...values)

/**
 * Result types per query. Types made with `sanity typegen` work: replace `declare module
 * "@sanity/client"` in the generated file with `declare module "iku-cms"`.
 */
export interface SanityQueries {}
/** Filled in by the file that `npx iku-cms types` makes: results per query, and documents per type. */
export interface IkuQueries {}
export interface IkuDocuments {}
