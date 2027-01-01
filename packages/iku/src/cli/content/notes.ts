/** What is found while one document is built, and where everything in it came from. */
import { createHash } from 'node:crypto'
import type { Json } from '../../core/content-store.js'
import { isObject, type Path, pathToString } from '../../core/paths.js'
import type { SchemaType } from '../../core/schema/index.js'
import { example, short } from './advice.js'
import type { ContentProblem, FolderDocument } from './types.js'

/** From the place in the document, so that running this again gives the same. */
export const keyOf = (path: Path, more = '') => createHash('sha256').update(`${pathToString(path)}/${more}`).digest('hex').slice(0, 12)

export type Notes = ReturnType<typeof createNotes>

export function createNotes(file: string, document: string, errors: ContentProblem[]) {
  const found: Pick<FolderDocument, 'references' | 'assets' | 'texts' | 'failed'> = { references: [], assets: [], texts: [], failed: [] }
  /** Where items of a list were written. Markdown makes several items from one. */
  const origins = new WeakMap<object, { path: Path; markdown: boolean }>()

  function fail(path: Path, message: string, fix: string): undefined {
    const at = pathToString(path)
    found.failed.push(at)
    errors.push({ file, document, path: at || undefined, message, fix })
  }
  const expected = (type: SchemaType, value: unknown, path: Path, what: string) =>
    fail(path, `Expected ${what}, and found ${short(value)}`, `Write ${example(type)}`)

  /** Remembers where something was written. */
  function origin<T extends object>(made: T, path: Path, markdown = false): T {
    origins.set(made, { path, markdown })
    return made
  }

  const locate = (content: Json, path: Path): ReturnType<FolderDocument['locate']> => {
    let at: Path = []
    let value: any = content
    for (const step of path) {
      const index = isObject(step) ? (Array.isArray(value) ? value.findIndex((v: any) => v?._key === step._key) : -1) : step
      value = value?.[index as number]
      const from = isObject(value) ? origins.get(value) : undefined
      if (from?.markdown) return { path: pathToString(from.path), markdown: (value.children as Json[]).map((c) => c.text).join('') }
      at = from ? from.path : [...at, index as number | string]
    }
    return { path: pathToString(at) }
  }
  return { ...found, fail, expected, origin, locate }
}
