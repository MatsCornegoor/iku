/** Reads a folder with content. Needs no database. */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, join, posix } from 'node:path'
import type { ResolvedConfig } from '../../core/config.js'
import { ID, type Json } from '../../core/content-store.js'
import { mimeForKey } from '../../core/media-store.js'
import { isObject } from '../../core/paths.js'
import { meant } from './advice.js'
import { buildDocument } from './build.js'
import { createFileReader, extensionOf, listFiles } from './files.js'
import type { ContentFolder, ContentProblem } from './types.js'

type Parsed = Map<string, { value?: unknown; error?: string }>

function parseFiles(root: string, files: string[]): Parsed {
  const parsed: Parsed = new Map()
  for (const file of files) {
    try { parsed.set(file, { value: JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '')) }) } catch (error) {
      parsed.set(file, { error: (error as Error).message })
    }
  }
  return parsed
}

/** The paths that documents use as a file. */
function usedPaths(parsed: Parsed): Set<string> {
  const used = new Set<string>()
  const find = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(find)
    if (!isObject(value)) return
    for (const [key, v] of Object.entries(value)) if (key === 'asset' && typeof v === 'string') used.add(posix.normalize(v)); else find(v)
  }
  for (const { value } of parsed.values()) find(value)
  return used
}

/** Why something in a file is not a document that can be stored. `seen` has the file of each _id so far. */
function problemOf(item: unknown, file: string, seen: Map<string, string>, { schema }: ResolvedConfig): Omit<ContentProblem, 'file'> | undefined {
  const names = schema.documentTypes.map((t) => t.name)
  if (!isObject(item) || typeof item._id !== 'string' || typeof item._type !== 'string') {
    const id = basename(file, '.json').replace(/[^\w-]+/g, '-').replace(/^-+/, '') || 'my-page'
    const start = `{ "_id": "${id}", "_type": "${names[0] ?? 'page'}", … }`
    const fix = `Start with ${start}. Keep files that are not content outside this folder`
    return { path: undefined, message: 'This is not a document: it needs an "_id" and a "_type"', fix }
  }
  const { _id: id, _type: type } = item
  if (!schema.getDocument(type)) {
    const fix = `${meant(type, names)}The types are: ${names.join(', ')}`
    return { document: id, path: '_type', message: `There is no document type "${type}"`, fix }
  }
  if (!ID.test(id)) {
    const fix = 'Use up to 128 letters, digits, "-" and "_", such as "page-home", and do not start with "drafts."'
    return { document: id, path: '_id', message: `"${id}" cannot be an _id`, fix }
  }
  const before = seen.get(id)
  if (before) return { document: id, path: '_id', message: `The _id "${id}" is also used in ${before}`, fix: 'Give each document an _id of its own' }
}

/** Reads a folder, and turns its documents into what the database holds. Reports everything that does not fit the content model. */
export function readContent(folder: string, config: ResolvedConfig): ContentFolder {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`${folder} is not a folder`)
  const root = realpathSync(folder)
  const result: ContentFolder = { root, documents: [], files: new Map(), errors: [], warnings: [] }
  const { documents, errors, warnings } = result
  const all = listFiles(root, (file) => {
    errors.push({ file, message: 'This is a link to something outside the folder', fix: 'Put the file itself in the folder' })
  })

  const parsed = parseFiles(root, all.filter((f) => f.toLowerCase().endsWith('.json')))
  // A document can offer a .json file for download. That one is not a document itself.
  const downloads = usedPaths(parsed)
  const files = createFileReader(result)
  const seen = new Map<string, string>()
  for (const [file, { value, error }] of parsed) {
    if (downloads.has(file)) continue
    if (error) {
      const fix = 'Check the commas and quotes around that place. A line break in a text is written as \\n'
      errors.push({ file, message: `This is not valid JSON: ${error}`, fix })
      continue
    }
    for (const [index, item] of (Array.isArray(value) ? value : [value]).entries()) {
      const problem = problemOf(item, file, seen, config)
      if (problem) { errors.push({ file, ...problem, path: problem.path ?? (Array.isArray(value) ? `[${index}]` : undefined) }); continue }
      const { _id: id, _type: type } = item as Json
      seen.set(id, file)
      if (id.includes('.')) {
        const fix = 'Use "-" instead, unless it has to stay private'
        warnings.push({ file, document: id, path: '_id', message: 'Visitors never see a document with a dot in its _id', fix })
      }
      documents.push(buildDocument(item, config.schema.getDocument(type)!, { file, errors, translations: config.translations, readFile: files.read }))
    }
  }
  if (!parsed.size) {
    const fix = 'Write one file per document. `npx iku-cms content:model` explains how'
    errors.push({ file: '.', message: 'There are no .json files in this folder', fix })
  }
  const isMedia = (file: string) => /^(image|video|audio)\/|pdf$/.test(mimeForKey(`.${extensionOf(file)}`))
  for (const file of all) if (!files.used.has(file) && isMedia(file)) warnings.push({ file, message: 'No document uses this file, so it is left out' })
  return result
}
