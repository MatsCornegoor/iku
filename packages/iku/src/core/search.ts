import type { Json } from './content-store.js'
import { getAt, isObject } from './paths.js'
import { titlePath } from './preview.js'
import { withoutPrivate } from './schema/compile.js'
import type { SchemaType } from './schema/types.js'

/** Stored with every text. Change it when the texts are made in a different way, and all of them are made again. */
export const SEARCH_VERSION = '1:'

const LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', ı: 'i' }
/** The same text for "Café", "CAFE" and "cafe", on one line. */
export const fold = (text: string) =>
  text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/[ßæœøłđðı]/g, (c) => LETTERS[c]).replace(/[\s\0]+/g, ' ')

export const wordsOf = (search: string | undefined, max = 8) => [...new Set(fold(search ?? '').split(' ').filter(Boolean))].slice(0, max)

/** Every text in a value. Keys such as `_type` and `_ref` are internal, so finding those would only confuse people. */
function textsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(textsIn)
  if (!isObject(value)) return []
  if (value._type === 'block' && Array.isArray(value.children)) {
    // One line, so that a word of which a part is bold is still one word.
    const line = value.children.map((c) => (isObject(c) && typeof c.text === 'string' ? c.text : ` ${textsIn(c).join(' ')} `)).join('')
    return [line, ...textsIn(value.markDefs)]
  }
  return Object.entries(value).flatMap(([key, child]) => (key.startsWith('_') ? [] : textsIn(child)))
}

/** What a document is found by. Both start with a space, so that a space in front of a word finds where words begin. */
export function searchTexts(type: SchemaType | undefined, document: Json, translated: boolean) {
  document = withoutPrivate(type, document)
  const { language, translationGroup, ...rest } = document
  const path = type && titlePath(type)
  const title = path && getAt(document, path.split('.'))
  return {
    title: fold(` ${typeof title === 'string' ? title : ''}`),
    body: fold(` ${textsIn(translated ? rest : document).join('\n')}`),
  }
}
