import type { Db } from './db.js'
import { indexColumn } from './migrate.js'
import type { DocumentDefinition, FieldDefinition, NamedDefinition } from './schema/types.js'

export interface Language { id: string; title: string }
export interface TranslationsConfig {
  /** For example `[{ id: 'nl', title: 'Nederlands' }, { id: 'en', title: 'English' }]`. */
  languages: Language[]
  /** Document types that have a version per language. */
  types: string[]
  /** The language of existing content, and the one without a prefix in the address. Defaults to the first. */
  defaultLanguage?: string
}
export type Translations = Required<TranslationsConfig>

/**
 * Each language is a document of its own. `language` says which, and `translationGroup` holds the id
 * of the document the first translation was made from. That one has no group itself, so making a
 * translation never changes it.
 */
export const TRANSLATION_FIELDS = ['language', 'translationGroup']
export const groupOf = (id: string, document: Record<string, any>): string => document.translationGroup ?? id
/** For in an English sentence: "Dutch", where the title is often "Nederlands". */
export function languageName({ id, title }: Language): string {
  try { return new Intl.DisplayNames('en', { type: 'language', fallback: 'none' }).of(id) ?? title } catch { return title }
}
export const isTranslated = (translations: Translations | null, type: string) => !!translations?.types.includes(type)

export function resolveTranslations(config: TranslationsConfig | undefined, types: NamedDefinition[]): Translations | null {
  if (!config) return null
  const fail = (message: string): never => { throw new Error(`Translations: ${message}`) }
  const ids = config.languages.map((l) => l.id)
  if (!ids.length) fail('add at least one language')
  for (const id of ids) if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(id)) fail(`"${id}" is not a language code such as "nl" or "pt-BR"`)
  if (new Set(ids).size < ids.length) fail('a language is listed twice')
  for (const type of config.types) if (!types.some((t) => t.name === type && t.type === 'document')) fail(`"${type}" is not a document type`)
  const defaultLanguage = config.defaultLanguage ?? ids[0]
  if (!ids.includes(defaultLanguage)) fail(`the default language "${defaultLanguage}" is not in the list`)
  return { languages: config.languages, types: config.types, defaultLanguage }
}

/** Adds the two fields to translated types, and lets each language have its own page with the same slug. */
export function withTranslationFields(types: NamedDefinition[], translations: Translations | null): NamedDefinition[] {
  if (!translations) return types
  return types.map((type) => {
    if (type.type !== 'document' || !translations.types.includes(type.name)) return type
    const { fields } = type as DocumentDefinition
    const own = [
      { name: 'language', type: 'string', hidden: true, initialValue: translations.defaultLanguage },
      { name: 'translationGroup', type: 'string', hidden: true },
    ].filter((f) => !fields.some((g) => g.name === f.name)) as FieldDefinition[]
    return {
      ...type,
      fields: [...fields.map((f) => (f.name === 'slug' ? { ...f, options: { unique: 'language', ...(f as { options?: object }).options } } as FieldDefinition : f)), ...own],
    } as DocumentDefinition
  })
}

/** Content from before translations were turned on is in the default language. */
export async function fillLanguage(db: Db, { types, defaultLanguage }: Translations): Promise<number> {
  const { rowsAffected } = await db.execute(
    `UPDATE documents SET draft_json = json_insert(draft_json, '$.language', ?), published_json = json_insert(published_json, '$.language', ?)
     WHERE doc_type IN (SELECT value FROM json_each(?)) AND ${indexColumn('language', 'draft')} IS NULL`, [defaultLanguage, defaultLanguage, JSON.stringify(types)])
  return rowsAffected
}
