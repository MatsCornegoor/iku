/** Fills a site with the documents and files of a folder. `readContent` needs no database, `checkContent` only reads from it, and `writeContent` changes it. */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, posix, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { isDeepStrictEqual } from 'node:util'
import type { ResolvedConfig } from '../core/config.js'
import { slugOf } from '../core/config.js'
import { APPLIED, ID, type Json, MAX_BYTES } from '../core/content-store.js'
import { type Db, openDb } from '../core/db.js'
import { type Env, readEnv } from '../core/env.js'
import { ALLOWED, type AssetMeta, createMediaStore, createStorage, MAX_UPLOAD_BYTES, mimeForKey } from '../core/media-store.js'
import { isObject, type Path, pathToString } from '../core/paths.js'
import { type CurrentUser, memberOf, type SchemaType, validateDocument } from '../core/schema/index.js'
import { groupOf, isTranslated } from '../core/translations.js'
import { type Cms, createCms } from '../server/cms.js'
import { openContent } from '../server/plugins.js'
import { imageSize, type ImageSize } from './image-size.js'
import { markdownToBlocks } from './markdown.js'

export interface ContentProblem { /** The path in the folder. */ file: string; /** The id of the document. */ document?: string; /** Where in the document, such as `sections[0].heading`. */ path?: string; message: string; fix?: string }
/** A file in the folder that a document uses. The id comes from what is in it. */
export interface ContentFile { id: string; file: string; path: string; mimeType: string; size: number; dimensions?: ImageSize; alt?: string }
interface FoundReference { path: string; id: string; to: string[]; weak: boolean }
/** The alternative text of an image whose field has no place for it, so it belongs to the file. */
interface FileText { asset: string; alt: string; path: string }
export interface FolderDocument {
  id: string; type: string; file: string
  /** As it is stored, apart from `_id`. */
  content: Json
  references: FoundReference[]; assets: { id: string; path: string; image: boolean; own: boolean }[]; texts: FileText[]
  /** Where something is wrong already, so that it is reported once. */
  failed: string[]
  /** The place in the file of a place in `content`. */
  locate: (path: Path) => { path: string; markdown?: string }
}
export interface ContentFolder { root: string; documents: FolderDocument[]; files: Map<string, ContentFile>; errors: ContentProblem[]; warnings: ContentProblem[] }

/** As strict as for an admin, who sees every field. */
const ADMIN: CurrentUser = { id: '', email: '', name: 'Command line', role: 'admin' }
const UNSEEN = 'which cannot be seen without a history'
const MARKDOWN = '_markdown'
const EXTENSIONS: Record<string, string> = { jpeg: 'jpg', tif: 'tiff' }
const extensionOf = (name: string) => { const e = /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? ''; return EXTENSIONS[e] ?? e }
const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ')
const short = (value: unknown) => { const text = JSON.stringify(value) ?? ''; return text.length > 60 ? `${text.slice(0, 60)}…` : text }

/** The name that was probably meant. */
function nearest(name: string, names: string[]): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j ? Math.min(next[j - 1] + 1, up + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])) : i], [])
    return row[b.length]
  }
  const [best] = names.map((n) => ({ n, d: distance(name.toLowerCase(), n.toLowerCase()) })).sort((a, b) => a.d - b.d)
  return best && best.d <= Math.ceil(name.length / 3) ? best.n : undefined
}
const meant = (name: string, names: string[]) => { const found = nearest(name, names); return found ? `Did you mean "${found}"? ` : '' }

/** How a value of this type is written. */
function example(type: SchemaType): string {
  switch (type.kind) {
    case 'number': return 'a number, without quotes'
    case 'boolean': return 'true or false, without quotes'
    case 'date': return '"2026-01-31"'
    case 'datetime': return '"2026-01-31T09:00:00.000Z"'
    case 'slug': return '{ "_type": "slug", "current": "lower-case-words" }'
    case 'geopoint': return '{ "_type": "geopoint", "lat": 52.37, "lng": 4.9 }'
    case 'reference': return `{ "_type": "reference", "_ref": "the _id of a ${type.to.join(' or ')}" }`
    case 'image': case 'file': return `{ "_type": "${type.kind}", "asset": "./${type.kind}s/example.${type.kind === 'image' ? 'jpg' : 'pdf'}" }`
    case 'array': return type.of.some((m) => m.kind === 'block') ? '{ "_markdown": "Text with **bold** words" }, or a list of blocks' : `a list: [${type.of.map((m) => (m.kind === 'object' ? `{ "_type": "${m.name}", … }` : example(m))).join(' | ')}]`
    case 'block': return '{ "_markdown": "Text with **bold** words" }'
    case 'object': return `{ ${type.fields.map((f) => `"${f.name}": …`).join(', ')} }`
    default: return '"text"'
  }
}

/** The file behind a path from a document, which may not leave the folder, also not through a link. */
function inside(root: string, path: string): { file: string } | { message: string; fix: string } {
  const fix = 'Put the file in the folder, and write its path from there, such as "./images/bread.jpg"'
  if (/^[a-z][a-z\d+.-]+:/i.test(path) || path.startsWith('//')) return { message: `"${path}" is an address. Files are not downloaded`, fix }
  if (/^([/\\~]|[a-z]:)/i.test(path)) return { message: `"${path}" is a path outside the folder`, fix }
  if (path.includes('\\') || path.includes('\0')) return { message: `"${path}" is not a path`, fix: 'Separate folders with "/"' }
  if (path.split('/').includes('..')) return { message: `"${path}" has ".." in it`, fix: 'Write the path from the folder that you apply, also in a file in a subfolder: "./images/bread.jpg"' }
  const file = resolve(root, path)
  if (!existsSync(file)) return { message: `There is no file "${path}"`, fix }
  const real = realpathSync(file)
  if (!real.startsWith(root + sep)) return { message: `"${path}" is a link to something outside the folder`, fix: 'Put the file itself in the folder' }
  if (!statSync(real).isFile()) return { message: `"${path}" is not a file`, fix }
  return { file: real }
}

/** All files, without hidden ones and `node_modules`. Links are not followed, and reported when they point elsewhere. */
function listFiles(root: string, outside: (file: string) => void): string[] {
  const walk = (folder: string): string[] => readdirSync(join(root, folder), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((entry) => {
    const path = posix.join(folder, entry.name)
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return []
    if (entry.isSymbolicLink()) { const to = join(root, path); if (!existsSync(to) || !realpathSync(to).startsWith(root + sep)) outside(path); return [] }
    return entry.isDirectory() ? walk(path) : entry.isFile() ? [path] : []
  })
  return walk('')
}

/** Reads a folder, and turns its documents into what the database holds. Reports everything that does not fit the content model. */
export function readContent(folder: string, config: ResolvedConfig): ContentFolder {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new Error(`${folder} is not a folder`)
  const root = realpathSync(folder)
  const result: ContentFolder = { root, documents: [], files: new Map(), errors: [], warnings: [] }
  const all = listFiles(root, (file) => result.errors.push({ file, message: 'This is a link to something outside the folder', fix: 'Put the file itself in the folder' }))

  const parsed = new Map<string, { value?: unknown; error?: string }>()
  for (const file of all.filter((f) => f.toLowerCase().endsWith('.json'))) {
    try { parsed.set(file, { value: JSON.parse(readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '')) }) } catch (error) { parsed.set(file, { error: (error as Error).message }) }
  }
  // A document can offer a .json file for download. That one is not a document itself.
  const used = new Set<string>()
  const findUsed = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(findUsed)
    if (isObject(value)) for (const [k, v] of Object.entries(value)) { if (k === 'asset' && typeof v === 'string') used.add(posix.normalize(v)); else findUsed(v) }
  }
  for (const { value } of parsed.values()) findUsed(value)

  const reader = createReader(result, config)
  const seen = new Map<string, string>()
  for (const [file, { value, error }] of parsed) {
    if (used.has(file)) continue
    if (error) { result.errors.push({ file, message: `This is not valid JSON: ${error}`, fix: 'Check the commas and quotes around that place. A line break in a text is written as \\n' }); continue }
    for (const [index, item] of (Array.isArray(value) ? value : [value]).entries()) {
      const where = Array.isArray(value) ? `[${index}]` : undefined
      const fail = (message: string, fix: string, path = where) => { result.errors.push({ file, path, message, fix }) }
      if (!isObject(item) || typeof item._id !== 'string' || typeof item._type !== 'string') {
        fail('This is not a document: it needs an "_id" and a "_type"', `Start with { "_id": "${basename(file, '.json').replace(/[^\w-]+/g, '-').replace(/^-+/, '') || 'my-page'}", "_type": "${config.schema.documentTypes[0]?.name ?? 'page'}", … }. Keep files that are not content outside this folder`)
        continue
      }
      const type = config.schema.getDocument(item._type)
      const names = config.schema.documentTypes.map((t) => t.name)
      if (!type) { result.errors.push({ file, document: item._id, path: '_type', message: `There is no document type "${item._type}"`, fix: `${meant(item._type, names)}The types are: ${names.join(', ')}` }); continue }
      if (!ID.test(item._id)) { result.errors.push({ file, document: item._id, path: '_id', message: `"${item._id}" cannot be an _id`, fix: 'Use up to 128 letters, digits, "-" and "_", such as "page-home", and do not start with "drafts."' }); continue }
      const before = seen.get(item._id)
      if (before) { result.errors.push({ file, document: item._id, path: '_id', message: `The _id "${item._id}" is also used in ${before}`, fix: 'Give each document an _id of its own' }); continue }
      seen.set(item._id, file)
      if (item._id.includes('.')) result.warnings.push({ file, document: item._id, path: '_id', message: 'Visitors never see a document with a dot in its _id', fix: 'Use "-" instead, unless it has to stay private' })
      result.documents.push(reader.document(item, type, file))
    }
  }
  if (!parsed.size) result.errors.push({ file: '.', message: 'There are no .json files in this folder', fix: 'Write one file per document. `npx iku-cms content:model` explains how' })
  for (const file of all) if (!reader.usedFiles.has(file) && /^(image|video|audio)\/|pdf$/.test(mimeForKey(`.${extensionOf(file)}`))) result.warnings.push({ file, message: 'No document uses this file, so it is left out' })
  return result
}

function createReader({ root, files, errors, warnings }: ContentFolder, config: ResolvedConfig) {
  const { translations } = config
  const usedFiles = new Set<string>()
  const known = new Map<string, ContentFile | { message: string; fix: string }>()

  function readAsset(path: string): ContentFile | { message: string; fix: string } {
    const place = inside(root, path)
    if ('message' in place) return place
    const file = place.file.slice(root.length + 1).split(sep).join('/')
    usedFiles.add(file).add(posix.normalize(path))
    const cached = known.get(file)
    if (cached) return cached
    const read = (): ContentFile | { message: string; fix: string } => {
      const extension = extensionOf(file)
      const mimeType = Object.keys(ALLOWED).find((m) => ALLOWED[m] === extension)
      if (!mimeType) return { message: `Files of type "${extension || 'unknown'}" are not allowed`, fix: `Use one of: ${Object.values(ALLOWED).join(', ')}` }
      const { size } = statSync(place.file)
      if (size > MAX_UPLOAD_BYTES) return { message: `"${path}" is larger than 100 MB`, fix: 'Make the file smaller' }
      if (!size) return { message: `"${path}" is empty`, fix: 'Put a real file there' }
      const bytes = readFileSync(place.file)
      let dimensions: ImageSize | undefined
      try { dimensions = imageSize(bytes, mimeType) } catch (error) { return { message: `"${path}" cannot be used. ${(error as Error).message}`, fix: 'Save the image again, with the extension of its real type' } }
      if (mimeType.startsWith('image/') && !dimensions) warnings.push({ file, message: 'The width and height of this image could not be read, and a site may need them', fix: mimeType === 'image/svg+xml' ? 'Add a viewBox to the <svg>' : 'Use jpg, png, webp, gif, avif or svg' })
      // From the content: another picture with the same name is a new file, so that pages that are online keep the old one until they are published again.
      const id = `file-${createHash('sha256').update(bytes).digest('hex').slice(0, 40)}`
      const found = files.get(id) ?? { id, file, path: place.file, mimeType, size, dimensions }
      files.set(id, found)
      return found
    }
    const found = read()
    known.set(file, found)
    return found
  }

  function document(source: Json, root: SchemaType, file: string): FolderDocument {
    const references: FoundReference[] = []
    const assets: FolderDocument['assets'] = []
    const texts: FileText[] = []
    const failed: string[] = []
    /** Where items of a list were written. Markdown makes several items from one. */
    const origins = new WeakMap<object, { path: Path; markdown?: true }>()
    const fail = (path: Path, message: string, fix: string) => {
      const at = pathToString(path)
      failed.push(at)
      errors.push({ file, document: source._id, path: at || undefined, message, fix })
    }
    /** From the place in the document, so that running this again gives the same. */
    const keyOf = (path: Path, more = '') => createHash('sha256').update(`${pathToString(path)}/${more}`).digest('hex').slice(0, 12)
    const expected = (type: SchemaType, value: unknown, path: Path, what: string) => fail(path, `Expected ${what}, and found ${short(value)}`, `Write ${example(type)}`)

    /** The fields of a type, and nothing else. */
    function fields(type: SchemaType, value: Json, path: Path, own: string[], taken: Json = {}): Json {
      const names = type.fields.map((f) => f.name)
      for (const key of Object.keys(value)) {
        if (own.includes(key) || names.includes(key) || key === '_type' || (key === '_key' && typeof path.at(-1) === 'number')) continue
        const all = [...own.filter((n) => !n.startsWith('_')), ...names]
        const reason = /^_(rev|createdAt|updatedAt|publishedAt|key)$/.test(key) ? 'Leave it out: it is filled in by itself. '
          : (key === 'language' || key === 'translationGroup') && type.kind === 'document' ? `Leave it out: "${type.name}" has no translations${translations ? `. Types that have them: ${translations.types.join(', ')}` : ''}. ` : meant(key, all)
        fail([...path, key], `"${key}" is not a field of ${type.kind === 'document' ? `the type "${type.name}"` : `"${type.name}"`}`, `${reason}${all.length ? `The fields are: ${all.join(', ')}` : 'It has no fields of its own'}`)
      }
      const done: Json = { ...taken }
      for (const field of type.fields) {
        const child = build(field.type, value[field.name], [...path, field.name])
        if (child !== undefined) done[field.name] = child
      }
      return done
    }

    /** Gives the value as it is stored, or undefined when it is empty or wrong. */
    function build(type: SchemaType, value: unknown, path: Path, member = false): unknown {
      if (value === undefined || value === null) return undefined
      const wrong = (what: string) => { expected(type, value, path, what) }
      const named = (name: string, ...others: string[]) => {
        if (!isObject(value) || value._type === undefined || [name, ...others].includes(value._type as string)) return true
        fail([...path, '_type'], `The _type should be "${name}" here, and not ${short(value._type)}`, `Write ${example(type)}`)
        return false
      }
      const only = (...names: string[]) => {
        for (const key of Object.keys(value as object)) if (!['_type', ...(member ? ['_key'] : []), ...names].includes(key)) fail([...path, key], `"${key}" does not belong in a ${type.kind}`, `Write ${example(type)}`)
      }
      const list = type.options.list?.map((o: any) => (isObject(o) ? o.value : o)) as unknown[] | undefined
      if (list && type.kind !== 'array' && !list.includes(value)) return fail(path, `${short(value)} is not one of the options`, `Use one of: ${list.map((v) => JSON.stringify(v)).join(', ')}`)

      switch (type.kind) {
        case 'number': return typeof value === 'number' ? value : wrong('a number')
        case 'boolean': return typeof value === 'boolean' ? value : wrong('true or false')
        case 'date': return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : wrong('a date')
        case 'datetime': return typeof value === 'string' && value.includes('T') && !Number.isNaN(Date.parse(value)) ? value : wrong('a date and time')
        case 'slug': {
          if (!isObject(value) || typeof value.current !== 'string') return wrong('a slug')
          if (!named('slug')) return
          only('current')
          if (/[\s?#]/.test(value.current)) return fail([...path, 'current'], `${short(value.current)} cannot be part of an address`, 'Use no spaces, question marks or #: "lower-case-words"')
          return { _type: 'slug', current: value.current }
        }
        case 'geopoint': {
          if (!isObject(value) || typeof value.lat !== 'number' || typeof value.lng !== 'number' || Math.abs(value.lat) > 90 || Math.abs(value.lng) > 180) return wrong('a place on the map')
          if (!named('geopoint')) return
          only('lat', 'lng', 'alt')
          return { _type: 'geopoint', lat: value.lat, lng: value.lng, ...(typeof value.alt === 'number' && { alt: value.alt }) }
        }
        case 'reference': {
          if (!isObject(value) || typeof value._ref !== 'string' || !value._ref) return wrong('a reference')
          if (!named(member ? type.name : 'reference', 'reference')) return
          only('_ref', '_weak')
          const weak = type.weak || value._weak === true
          references.push({ path: pathToString(path), id: value._ref, to: type.to, weak })
          return { _type: member ? type.name : 'reference', _ref: value._ref, ...(weak && { _weak: true }) }
        }
        case 'image': case 'file': return buildAsset(type, value, path, member, named, wrong)
        case 'object': case 'document': {
          if (!isObject(value)) return wrong('an object')
          if (type.kind === 'object' && !named(type.name, 'object')) return
          return fields(type, value, path, type.kind === 'document' ? ['_id'] : [], { ...((member || typeof value._type === 'string') && { _type: value._type ?? type.name }) })
        }
        case 'array': return buildList(type, value, path)
        case 'block': return isObject(value) ? buildBlock(type, value, path) : wrong('a block of text')
        default: return typeof value === 'string' ? value : wrong('text')
      }
    }

    function buildAsset(type: SchemaType, value: unknown, path: Path, member: boolean, named: (name: string, ...others: string[]) => boolean, wrong: (what: string) => void) {
      const isImage = type.kind === 'image'
      if (!isObject(value)) return wrong(isImage ? 'an image' : 'a file')
      if (!named(member ? type.name : type.kind, type.kind)) return
      const done: Json = { _type: member ? type.name : type.kind }
      const at = [...path, 'asset']
      const { asset } = value
      let file: ContentFile | undefined
      if (typeof asset === 'string') {
        const found = readAsset(asset)
        if ('message' in found) fail(at, found.message, found.fix)
        else if (!accepts(type, found)) fail(at, `"${asset}" is of type ${found.mimeType}, which this field does not take`, `Use ${type.options.accept ?? 'an image'}`)
        else file = found
      } else if (isObject(asset) && typeof asset._ref === 'string') assets.push({ id: asset._ref, path: pathToString(at), image: isImage, own: false })
      else if (asset !== undefined && asset !== null) expected(type, asset, at, 'the path of a file')
      else if (Object.keys(value).some((k) => !k.startsWith('_'))) fail(path, `There is no "asset" with the ${type.kind}`, `Write ${example(type)}`)
      else return
      if (file) assets.push({ id: file.id, path: pathToString(at), image: isImage, own: true })
      const ref = file?.id ?? (isObject(asset) && typeof asset._ref === 'string' ? asset._ref : undefined)
      if (ref) done.asset = { _type: 'reference', _ref: ref }
      for (const name of isImage ? ['hotspot', 'crop'] : []) {
        const part = value[name]
        if (part === undefined || part === null) continue
        const needs = name === 'hotspot' ? ['x', 'y'] : ['top', 'bottom', 'left', 'right']
        if (isObject(part) && needs.every((n) => typeof part[n] === 'number' && part[n] >= 0 && part[n] <= 1)) done[name] = part
        else fail([...path, name], `This is not a ${name}`, `Write { ${needs.map((n) => `"${n}": ${name === 'hotspot' ? 0.5 : 0}`).join(', ')} }, with numbers from 0 to 1`)
      }
      // Without a field for it, the text is kept with the file, where the studio has it too.
      const alone = isImage && 'alt' in value && !type.fields.some((f) => f.name === 'alt')
      const { alt, ...rest } = value
      const text = typeof alt === 'string' ? alt.trim() : ''
      if (alone && typeof alt !== 'string' && alt !== null) fail([...path, 'alt'], `Expected text, and found ${short(alt)}`, 'Write "text"')
      if (alone && text && ref) texts.push({ asset: ref, alt: text, path: pathToString([...path, 'alt']) })
      if (file && text) file.alt ??= text
      return { ...done, ...fields(type, alone ? rest : value, path, isImage ? ['asset', 'hotspot', 'crop'] : ['asset']) }
    }

    function buildList(type: SchemaType, value: unknown, path: Path) {
      const block = type.of.find((m) => m.kind === 'block')
      const whole = isObject(value) && MARKDOWN in value
      if (!Array.isArray(value) && !whole) return void expected(type, value, path, block ? 'rich text' : 'a list')
      const allowed = type.options.list?.map((o: any) => (isObject(o) ? o.value : o)) as unknown[] | undefined
      const done: unknown[] = []
      for (const [index, item] of (whole ? [value] : value as unknown[]).entries()) {
        const at: Path = whole ? path : [...path, index]
        if (isObject(item) && MARKDOWN in item) {
          const markdown = item[MARKDOWN]
          if (!block) { fail(at, 'Markdown is only possible in rich text', `Write ${example(type)}`); continue }
          if (typeof markdown !== 'string' || Object.keys(item).length > 1) { fail(at, `"${MARKDOWN}" has to be text, with nothing next to it`, `Write { "${MARKDOWN}": "Text with **bold** words" }`); continue }
          const blocks = markdownToBlocks(markdown, block, { other: type.of.filter((m) => m !== block), key: (place) => keyOf(at, `m${place}`), complain: (message, fix) => fail(at, message, fix) })
          blocks.forEach((b, i) => { const made = { ...b, _key: keyOf(at, String(i)) }; origins.set(made, { path: at, markdown: true }); done.push(made) })
          continue
        }
        const member = memberOf(type, item)
        if (!member) {
          const names = type.of.map((m) => m.name)
          const given = isObject(item) ? item._type : undefined
          if (given !== undefined) fail([...at, '_type'], `${short(given)} is not allowed in this list`, `${meant(String(given), names)}This list can hold: ${names.join(', ')}`)
          else if (isObject(item)) fail(at, 'This item needs a "_type"', `Add "_type" with one of: ${quoted(names)}`)
          else fail(at, `${short(item)} is not allowed in this list`, `Write ${type.of.map(example).join(', or ')}`)
          continue
        }
        if (allowed && !allowed.includes(item)) { fail(at, `${short(item)} is not one of the options`, `Use one of: ${allowed.map((v) => JSON.stringify(v)).join(', ')}`); continue }
        const made = build(member, item, at, true)
        if (made === undefined) continue
        if (!isObject(made)) { done.push(made); continue }
        const key = (item as Json)._key
        if (key !== undefined && (typeof key !== 'string' || !key)) fail([...at, '_key'], 'A _key has to be text', 'Leave it out: it is filled in by itself')
        const keyed = { ...made, _key: typeof key === 'string' && key ? key : keyOf(at) }
        if (done.some((d) => isObject(d) && d._key === keyed._key)) fail([...at, '_key'], `The _key "${keyed._key}" is used twice in this list`, 'Leave it out: it is filled in by itself')
        origins.set(keyed, { path: at })
        done.push(keyed)
      }
      return whole && !done.length ? undefined : done
    }

    /** Rich text that was written as blocks. */
    function buildBlock(type: SchemaType, value: Json, path: Path) {
      const one = (name: string, given: unknown, options: { value: string }[]) => options.some((o) => o.value === given) || fail([...path, name], `${short(given)} is not possible here`, `Use one of: ${quoted(options.map((o) => o.value)) || 'none'}`)
      for (const key of Object.keys(value)) if (!['_type', '_key', 'style', 'listItem', 'level', 'children', 'markDefs'].includes(key)) fail([...path, key], `"${key}" does not belong in a block of text`, 'A block has: style, listItem, level, children, markDefs')
      if (value._type !== undefined && value._type !== type.name) return void fail([...path, '_type'], `The _type should be "${type.name}" here`, `Write ${example(type)}`)
      const { style = 'normal', listItem, level } = value
      one('style', style, type.styles)
      if (listItem !== undefined) one('listItem', listItem, type.lists)
      if (level !== undefined && !(Number.isInteger(level) && level > 0)) fail([...path, 'level'], 'The level of a list item is a whole number from 1', 'Write 1')
      const given = (name: string): unknown[] => {
        if (value[name] === undefined || Array.isArray(value[name])) return value[name] ?? []
        fail([...path, name], `Expected a list, and found ${short(value[name])}`, `Write [ … ], or use ${example(type)}`)
        return []
      }
      const keys: string[] = []
      const markDefs = given('markDefs').flatMap((def, i) => {
        const at = [...path, 'markDefs', i]
        const annotation = isObject(def) ? type.annotations.find((a) => a.name === def._type) : undefined
        if (!annotation || !isObject(def)) return fail(at, `${short(isObject(def) ? def._type : def)} cannot be put behind text here`, `Use one of: ${quoted(type.annotations.map((a) => a.name)) || 'none'}`) ?? []
        if (typeof def._key !== 'string' || !def._key) return fail(at, 'This needs a "_key", which the marks of the text refer to', 'Add "_key": "a1", and put "a1" in the marks of the text') ?? []
        keys.push(def._key)
        const made = build(annotation, def, at, true)
        return isObject(made) ? [origin({ ...made, _key: def._key }, at)] : []
      })
      const children = given('children').flatMap((child, i) => {
        const at = [...path, 'children', i]
        const key = isObject(child) && typeof child._key === 'string' && child._key ? child._key : keyOf(at)
        if (isObject(child) && (child._type === undefined || child._type === 'span')) {
          const marks = child.marks ?? []
          if (typeof child.text !== 'string' || !Array.isArray(marks)) return fail(at, `Expected text, and found ${short(child)}`, 'Write { "_type": "span", "text": "…", "marks": [] }') ?? []
          for (const k of Object.keys(child)) if (!['_type', '_key', 'text', 'marks'].includes(k)) fail([...at, k], `"${k}" does not belong in a piece of text`, 'Write { "_type": "span", "text": "…", "marks": [] }')
          for (const mark of marks) if (!keys.includes(mark) && !type.decorators.some((d) => d.value === mark)) fail([...at, 'marks'], `${short(mark)} is not possible here`, `Use one of: ${quoted([...type.decorators.map((d) => d.value), ...keys])}. A link goes in markDefs, with its _key here`)
          return [{ _type: 'span', _key: key, text: child.text, marks }]
        }
        const member = isObject(child) ? type.of.find((m) => m.name === child._type) : undefined
        if (!member) return fail(at, `${short(isObject(child) ? child._type : child)} is not allowed in text`, `Use one of: ${quoted(['span', ...type.of.map((m) => m.name)])}`) ?? []
        const made = build(member, child, at, true)
        return isObject(made) ? [origin({ ...made, _key: key }, at)] : []
      })
      if (!children.length) fail([...path, 'children'], 'A block needs text', 'Write "children": [{ "_type": "span", "text": "…" }]')
      return { _type: type.name, style, ...(listItem !== undefined && { listItem, level: level ?? 1 }), markDefs, children }
    }
    const origin = <T extends object>(made: T, path: Path): T => { origins.set(made, { path }); return made }

    const content: Json = { _type: source._type, ...(build(root, source, []) as Json) }
    if (isTranslated(translations, root.name)) {
      const ids = translations!.languages.map((l) => l.id)
      if (content.language === undefined && content.translationGroup !== undefined) fail(['language'], 'A translation needs a "language"', `Use one of: ${quoted(ids)}`)
      else if (content.language !== undefined && !ids.includes(content.language)) fail(['language'], `"${content.language}" is not one of the languages of this site`, `Use one of: ${quoted(ids)}`)
      content.language ??= translations!.defaultLanguage
    }
    if (Buffer.byteLength(JSON.stringify(content)) > MAX_BYTES) fail([], 'This document is larger than 2 MB', 'Split it into several documents')

    const locate: FolderDocument['locate'] = (path) => {
      let at: Path = []
      let value: any = content
      for (const step of path) {
        const index = isObject(step) ? (Array.isArray(value) ? value.findIndex((v: any) => v?._key === step._key) : -1) : step
        value = value?.[index as number]
        const found = isObject(value) ? origins.get(value) : undefined
        if (found?.markdown) return { path: pathToString(found.path), markdown: (value.children as Json[]).map((c) => c.text).join('') }
        at = found ? found.path : [...at, index as number | string]
      }
      return { path: pathToString(at) }
    }
    return { id: source._id, type: root.name, file, content, references, assets, texts, failed, locate }
  }
  return { document, usedFiles }
}

/** Whether a field takes a file, as the browser decides it from `accept`. */
function accepts(type: SchemaType, { mimeType, file }: ContentFile): boolean {
  if (type.kind === 'image' && !mimeType.startsWith('image/')) return false
  const list: string[] = String(type.options.accept ?? '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean)
  return !list.length || list.some((a) => (a.startsWith('.') ? extensionOf(a) === extensionOf(file) : a.endsWith('/*') ? mimeType.startsWith(a.slice(0, -1)) : a === '*' || a === mimeType))
}

export interface ContentOptions { publish?: boolean; /** Also overwrite what was changed outside the folder. */ replace?: boolean }
export interface PlannedDocument {
  id: string; type: string; file: string
  /** `skip` is for documents that someone changed outside the folder. */
  action: 'create' | 'update' | 'none' | 'skip'
  publish: boolean
  reason?: string
}
export interface ContentPlan {
  documents: PlannedDocument[]; uploads: ContentFile[]; errors: ContentProblem[]; warnings: ContentProblem[]
  /** What `writeContent` needs. */
  changes: Parameters<Cms['content']['applyAll']>[0]; texts: { id: string; alt: string }[]
}
export type ContentCms = Pick<Cms, 'config' | 'db' | 'content' | 'media'>

/** Compares a folder with the database and decides what to do, without changing anything. Nothing may be written when there are errors. */
export async function checkContent(cms: ContentCms, folder: ContentFolder, { publish = false, replace = false }: ContentOptions = {}): Promise<ContentPlan> {
  const { schema, translations, history } = cms.config
  const errors = [...folder.errors]
  const warnings = [...folder.warnings]
  const { documents } = folder
  const problem = (d: FolderDocument, path: string, message: string, fix?: string): ContentProblem => ({ file: d.file, document: d.id, path: path || undefined, message, fix })
  const own = new Map(documents.map((d) => [d.id, d]))
  const ids = JSON.stringify(documents.map((d) => d.id))
  const existing = await cms.content.getMany(documents.map((d) => d.id))
  const inLanguage = (content: Json): Json => (isTranslated(translations, content._type) && typeof content.language !== 'string' ? { ...content, language: translations!.defaultLanguage } : content)

  /**
   * Whether the draft is still what this command wrote. Any change gives a document another `rev`. Publishing in the
   * studio does that too, so then the version in the history that this command made is compared with the draft.
   */
  const versions = async (condition: string) => new Map((await cms.db.execute(
    `SELECT document_id, kind, content_json FROM document_versions WHERE id IN (SELECT max(id) FROM document_versions WHERE document_id IN (SELECT value FROM json_each(?)) AND ${condition} GROUP BY document_id)`, [ids])).rows.map((r) => [String(r.document_id), r]))
  const [applied, latest] = await Promise.all([versions(`rev LIKE '${APPLIED}%'`), versions('1')])

  const plans = documents.map((d): PlannedDocument & { rev: string | null } => {
    const plan = { id: d.id, type: d.type, file: d.file, publish, rev: null }
    const now = existing.get(d.id)
    if (!now) return { ...plan, action: 'create' }
    const { rev } = now
    if (now.type !== d.type) {
      errors.push(problem(d, '_type', `"${d.id}" already exists, as a document of type "${now.type}"`, 'Use another _id. The type of a document cannot be changed'))
      return { ...plan, rev, action: 'skip', publish: false }
    }
    const draft = inLanguage(now.draft)
    const mine = rev.startsWith(APPLIED)
    if (isDeepStrictEqual(draft, d.content)) {
      const offline = publish && !replace && now.status === 'draft' && !mine && (!history || latest.get(d.id)?.kind === 'unpublished')
      if (offline) return { ...plan, rev, action: 'skip', publish: false, reason: history ? 'was taken offline in the studio' : `may have been taken offline in the studio, ${UNSEEN}` }
      return { ...plan, rev, action: 'none', publish: publish && (now.status === 'draft' || now.hasChanges) }
    }
    const version = applied.get(d.id)
    if (replace || mine || (version && isDeepStrictEqual(inLanguage(JSON.parse(String(version.content_json))), draft))) return { ...plan, rev, action: 'update' }
    return { ...plan, rev, action: 'skip', publish: false, reason: version ? 'was changed in the studio since the last time' : history ? 'already exists, and was not made from this folder' : `may have been changed in the studio, ${UNSEEN}` }
  })
  const planOf = new Map(plans.map((p) => [p.id, p]))

  // References, and which of them will be online.
  const elsewhere = [...new Set(documents.flatMap((d) => [...d.references.map((r) => r.id), ...(d.content.translationGroup ? [String(d.content.translationGroup)] : [])]))].filter((id) => !own.has(id))
  const others = await cms.content.getMany(elsewhere)
  const typeOf = (id: string) => own.get(id)?.type ?? others.get(id)?.type
  const online = (id: string) => !!planOf.get(id)?.publish || (existing.get(id) ?? others.get(id))?.status === 'published'
  for (const d of documents) {
    for (const r of d.references) {
      const type = typeOf(r.id)
      if (type && !r.to.includes(type)) errors.push(problem(d, r.path, `"${r.id}" is a document of type "${type}", which cannot be used here`, `Refer to a document of type ${r.to.join(' or ')}`))
      else if (!type) (r.weak ? warnings : errors).push(problem(d, r.path, `There is no document with the _id "${r.id}"`, `${meant(r.id, [...own.keys()])}Use the _id of a document in this folder or in the database`))
      if (!type || !r.to.includes(type)) d.failed.push(r.path)
    }
  }

  // Files that are in the library already, by their id.
  const assets = new Map((await cms.media.getMany([...new Set(documents.flatMap((d) => d.assets.map((a) => a.id)))])).map((a) => [a.id, a]))
  for (const d of documents) for (const a of d.assets) {
    const found = assets.get(a.id)
    if (!a.own && !found) errors.push(problem(d, a.path, `There is no file with the id "${a.id}" in the media library`, 'Write the path of a file in this folder, such as "./images/bread.jpg"'))
    else if (!a.own && a.image && !found!.mimeType.startsWith('image/')) errors.push(problem(d, a.path, `"${a.id}" is a file of type ${found!.mimeType}`, 'Use an image'))
  }

  for (const d of documents) {
    const plan = planOf.get(d.id)!
    if (plan.action === 'skip') continue
    const { markers, references } = await validateDocument(schema, d.content, ADMIN)
    for (const marker of markers) {
      const { path, markdown } = d.locate(marker.path)
      // Something that was left out because it is wrong is not missing as well.
      if (!markdown && d.failed.some((f) => f === path || (f && path && (f.startsWith(path) || path.startsWith(f))))) continue
      const message = `${marker.message}${markdown ? ` (at "${markdown.slice(0, 60)}")` : ''}`
      const fix = marker.message === 'Required' ? 'Fill this in: a document needs it before it can be published' : 'Change it to what the validation in the content model asks. A document cannot be published before that'
      if (marker.level === 'error' && plan.publish) errors.push(problem(d, path, message, fix))
      else warnings.push(problem(d, path, message, marker.level === 'error' ? fix : undefined))
    }
    if (!plan.publish) continue
    const stopped = await cms.content.events?.before({ id: d.id, type: d.type, document: d.content, previous: existing.get(d.id)?.published ?? null })
    if (stopped) errors.push(problem(d, '', stopped, 'A plugin of this site stops it. Change what it asks for'))
    for (const r of references) {
      if (r.asset || r.weak || r.id === d.id || !typeOf(r.id) || online(r.id)) continue
      const reason = planOf.get(r.id)?.reason
      errors.push(problem(d, d.locate(r.path).path, `"${r.id}" is not published${reason ? `, and is left alone because it ${reason}` : ''}`, reason ? 'Publish it in the studio first, or use --replace to overwrite it' : 'Publish it in the studio first, or add it to this folder'))
    }
  }
  await checkSlugs()
  if (translations) await checkTranslations()

  // Texts that belong to a file, unless someone wrote another one in the library.
  const texts = new Map<string, string>()
  for (const d of documents) for (const t of planOf.get(d.id)!.action === 'skip' ? [] : d.texts) {
    const current = texts.get(t.asset) ?? assets.get(t.asset)?.meta.alt ?? (assets.has(t.asset) ? undefined : folder.files.get(t.asset)?.alt)
    if (current === t.alt) continue
    if (current === undefined || (replace && !texts.has(t.asset))) { texts.set(t.asset, t.alt); continue }
    warnings.push(problem(d, t.path, `This image already has another alternative text in the media library ("${current.slice(0, 60)}"), which is left alone`, 'This field has no "alt" of its own, so an image has one text everywhere. Change it in the media library, or use --replace'))
  }

  // Per document, as the checks above go through all of them one by one.
  const place = new Map(folder.documents.map((d, i) => [d.id, i + 1]))
  for (const list of [errors, warnings]) list.sort((a, b) => (place.get(a.document ?? '') ?? 0) - (place.get(b.document ?? '') ?? 0))

  const active = plans.filter((p) => p.publish || p.action === 'create' || p.action === 'update')
  const needed = new Set(active.flatMap((p) => own.get(p.id)!.assets.filter((a) => a.own && !assets.has(a.id)).map((a) => a.id)))
  return {
    documents: plans.map(({ rev: _rev, ...p }) => p), uploads: [...folder.files.values()].filter((f) => needed.has(f.id)), errors, warnings,
    changes: active.map((p) => ({ id: p.id, draft: own.get(p.id)!.content, rev: p.rev, write: p.action !== 'none', publish: p.publish })), texts: [...texts].map(([id, alt]) => ({ id, alt })),
  }

  /** Two pages cannot have the same address. */
  async function checkSlugs() {
    const scope = (type: string, content: Json) => {
      const slug = slugOf(content)
      const unique = schema.getDocument(type)?.fields.find((f) => f.name === 'slug')?.type.options.unique
      return slug && unique !== false ? JSON.stringify([type, slug, unique ? content[unique] ?? null : null]) : undefined
    }
    const taken = new Map<string, string>()
    const slugs = documents.flatMap((d) => slugOf(d.content) ?? [])
    const { rows } = await cms.db.execute('SELECT id FROM documents WHERE published_slug IN (SELECT value FROM json_each(?))', [JSON.stringify(slugs)])
    for (const r of (await cms.content.getMany(rows.map((r) => String(r.id)))).values()) {
      const key = !planOf.get(r.id)?.publish && scope(r.type, r.published!)
      if (key) taken.set(key, r.id)
    }
    for (const d of documents) {
      const plan = planOf.get(d.id)!
      const key = plan.action !== 'skip' && scope(d.type, d.content)
      if (!key) continue
      const other = taken.get(key)
      if (other && other !== d.id) (plan.publish ? errors : warnings).push(problem(d, 'slug', `"${slugOf(d.content)}" is already the slug of the ${d.type} "${other}"`, 'Use another slug: two published documents cannot share one'))
      else taken.set(key, d.id)
    }
  }

  /** One document per language in a group, which has the id of the first one. */
  async function checkTranslations() {
    const translated = documents.filter((d) => isTranslated(translations, d.type))
    const groups = new Set(translated.map((d) => groupOf(d.id, d.content)))
    const { rows } = await cms.db.execute(
      `SELECT id, json_extract(draft_json, '$.language') AS language, coalesce(json_extract(draft_json, '$.translationGroup'), id) AS grp FROM documents
       WHERE doc_type IN (SELECT value FROM json_each(?)) AND coalesce(json_extract(draft_json, '$.translationGroup'), id) IN (SELECT value FROM json_each(?))`, [JSON.stringify(translations!.types), JSON.stringify([...groups])])
    const place = (group: unknown, language: unknown) => JSON.stringify([group, language ?? translations!.defaultLanguage])
    const taken = new Map(rows.filter((r) => !own.has(String(r.id)) || planOf.get(String(r.id))!.action === 'skip').map((r) => [place(r.grp, r.language), String(r.id)]))
    const inDatabase = new Set(rows.map((r) => String(r.grp)))
    for (const d of translated) {
      const group = d.content.translationGroup as string | undefined
      const first = group === undefined ? undefined : own.get(group)?.content ?? others.get(group)?.draft
      const fail = (message: string, fix: string) => errors.push(problem(d, 'translationGroup', message, fix))
      if (group !== undefined) {
        if (group === d.id) { fail('A document cannot be a translation of itself', 'Leave it out in the first language, and use its _id in the others'); continue }
        if (!first && !inDatabase.has(group)) { fail(`There is no document with the _id "${group}"`, `${meant(group, translated.map((t) => t.id))}Use the _id of the document in the first language`); continue }
        if (first && first._type !== d.type) { fail(`"${group}" is a document of type "${first._type}"`, `Use the _id of a document of type "${d.type}"`); continue }
        if (first?.translationGroup) { fail(`"${group}" is a translation itself`, `Use "${first.translationGroup}", the _id of the document in the first language`); continue }
      }
      if (planOf.get(d.id)!.action === 'skip' || d.failed.includes('language')) continue
      const key = place(group ?? d.id, d.content.language)
      const other = taken.get(key)
      if (other && other !== d.id) errors.push(problem(d, 'language', `"${other}" is already the version in "${d.content.language}"`, `Use another language, or the _id "${other}" to change that one`))
      else taken.set(key, d.id)
    }
  }
}

/** Files first, so that documents never point at something that is not there yet. The documents are written together, or not at all. */
export async function writeContent(cms: ContentCms, plan: ContentPlan): Promise<void> {
  if (plan.errors.length) throw new Error('This content has errors, so nothing was written')
  for (const { id, file, path, mimeType, size, dimensions, alt } of plan.uploads) {
    const meta: AssetMeta = { ...dimensions, ...(alt && { alt }) }
    await cms.media.importAsset({
      id, filename: basename(file), mimeType, size, meta,
      open: async () => {
        const bytes = await readFile(path)
        if (`file-${createHash('sha256').update(bytes).digest('hex').slice(0, 40)}` !== id) throw new Error(`${file} changed while this was running. Run it again`)
        return Readable.from([bytes])
      },
    })
  }
  await cms.content.applyAll(plan.changes)
  for (const { id, alt } of plan.texts) await cms.media.update(id, { alt })
}

/** Reads, checks and writes a folder. Nothing is written when the plan has errors, or with `dryRun`. */
export async function applyContent(cms: ContentCms, folder: string, { dryRun = false, ...options }: ContentOptions & { dryRun?: boolean } = {}): Promise<ContentPlan & { written: boolean }> {
  const plan = await checkContent(cms, readContent(folder, cms.config), options)
  const written = !dryRun && !plan.errors.length
  if (written) await writeContent(cms, plan)
  return { ...plan, written }
}

/** Opens the database without making tables or changing anything. One that does not exist yet counts as empty, and is then `missing`. */
export async function openForReading(config: ResolvedConfig, env: Env): Promise<{ cms: ContentCms; missing: boolean; close: () => Promise<void> }> {
  const connect = (db: Db): ContentCms => ({
    config, db, media: createMediaStore({ db, storage: createStorage(env) }),
    content: openContent(db, config).content,
  })
  const local = env.LIBSQL_URL.startsWith('file:')
  if (!local || existsSync(env.LIBSQL_URL.slice('file:'.length).split('?')[0])) {
    const db = openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN)
    try {
      const tables = (await db.execute(`SELECT name FROM sqlite_master WHERE name IN ('documents', 'media_assets', 'document_versions')`)).rows.length
      if (tables === 3) return { cms: connect(db), missing: false, close: async () => db.close() }
      if (tables) throw new Error('This database is from an older version. Run `npx iku-cms migrate` first')
      db.close()
    } catch (error) { db.close(); throw error }
  }
  const folder = await mkdtemp(join(tmpdir(), 'iku-empty-'))
  const cms = await createCms(config, { env: { ...env, LIBSQL_URL: `file:${join(folder, 'empty.db')}`, LIBSQL_AUTH_TOKEN: undefined, ADMIN_EMAIL: undefined, ADMIN_PASSWORD: undefined } })
  return { cms, missing: true, close: async () => { cms.db.close(); await rm(folder, { recursive: true, force: true }) } }
}

/** Where the content goes, without anything secret that is in the address. */
export function targetOf(env: Env) {
  const remote = !env.LIBSQL_URL.startsWith('file:')
  let url = env.LIBSQL_URL.split('?')[0]
  if (remote) { const { protocol, host, pathname } = new URL(url); url = `${protocol}//${host}${pathname === '/' ? '' : pathname}` }
  const files = env.S3_BUCKET ? { remote: true, place: `bucket ${env.S3_BUCKET}${env.S3_ENDPOINT ? ` at ${new URL(env.S3_ENDPOINT).host}` : ''}` } : { remote: false, place: env.MEDIA_DIR }
  return { database: { remote, place: url }, files }
}

export function describeTarget({ database, files }: ReturnType<typeof targetOf>): string[] {
  return [
    `Database: ${database.place}${database.remote ? '   REMOTE: on a server, and maybe of a live site' : ''}`,
    `Files:    ${files.place}${files.remote ? '   REMOTE' : ''}`,
    ...(database.remote && !files.remote ? ['Note: the database is remote, but files go to a folder on this computer, where the site may not find them. Set S3_* to the storage of the site'] : []),
  ]
}

const describeProblem = ({ file, document, path, message, fix }: ContentProblem) => [`  ${file}${document ? ` (${document})` : ''}${path ? `  ${path}` : ''}`, `    ${message}`, ...(fix ? [`    → ${fix}`] : [])]

/** The plan or the result as lines of text. */
export function describeContent(plan: ContentPlan & { written?: boolean }, { dryRun = false }: { dryRun?: boolean } = {}): string[] {
  const { documents, uploads, texts, errors, warnings } = plan
  const width = Math.min(40, Math.max(0, ...documents.map((d) => d.id.length)))
  const label = (d: PlannedDocument) => [{ create: 'new', update: 'changed', none: 'the same', skip: `LEFT ALONE: ${d.reason ?? 'see the errors'}` }[d.action], ...(d.publish ? ['published'] : [])].join(', ')
  const count = (action: PlannedDocument['action']) => documents.filter((d) => d.action === action).length
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  const skipped = documents.some((d) => d.action === 'skip' && d.reason)
  return [
    ...(errors.length ? [] : [...documents.map((d) => `  ${d.id.padEnd(width)}  ${d.type.padEnd(14)}  ${label(d)}`), ...uploads.map((f) => `  ${f.file}  new file${f.dimensions ? `, ${f.dimensions.width} × ${f.dimensions.height}` : ''}`), ...(texts.length ? [`  The alternative text of ${plural(texts.length, 'file')} in the media library`] : []), '']),
    ...(warnings.length ? [`${plural(warnings.length, 'warning')}:`, ...warnings.flatMap(describeProblem), ''] : []),
    ...(errors.length ? [`${plural(errors.length, 'error')}, so nothing was written:`, ...errors.flatMap(describeProblem)] : [
      `${dryRun ? 'This would be' : 'Done'}: ${count('create')} new, ${count('update')} changed, ${count('none')} the same, ${count('skip')} left alone. ${plural(uploads.length, 'new file')}. ${documents.filter((d) => d.publish).length} published`,
      ...(skipped ? ['To overwrite what was left alone, add --replace. The earlier version stays in the history'] : []),
      ...(dryRun ? ['Nothing was written (--dry-run)'] : documents.some((d) => d.publish) ? ['`next dev` shows this at once. A site in production does so after its next build, or when someone publishes in the studio'] : documents.some((d) => d.action === 'create' || d.action === 'update') ? ['These are drafts, which visitors do not see. Publish them in the studio, or add --publish'] : []),
    ]),
  ]
}

/** The command itself. False when something is wrong. */
export async function contentApply(folder: string | undefined, getConfig: () => Promise<ResolvedConfig>, { json = false, dryRun = false, publish = false, replace = false }: ContentOptions & { json?: boolean; dryRun?: boolean }): Promise<boolean> {
  const say = (lines: string[]) => { if (!json) console.log(lines.join('\n')) }
  let target: ReturnType<typeof targetOf> | undefined
  try {
    if (!folder) throw new Error('Give a folder with content, for example: npx iku-cms content:apply content')
    const config = await getConfig()
    const env = readEnv()
    target = targetOf(env)
    say([...describeTarget(target), ''])
    const { cms, close } = dryRun ? await openForReading(config, env) : await createCms(config, { env }).then((opened) => ({ cms: opened as ContentCms, close: async () => opened.db.close() }))
    try {
      const result = await applyContent(cms, resolve(folder), { dryRun, publish, replace })
      const { documents, uploads, texts, errors, warnings, written } = result
      say(describeContent(result, { dryRun }))
      if (json) console.log(JSON.stringify({ ok: !errors.length, written, dryRun, target, documents, files: uploads.map(({ id, file, mimeType, size, dimensions }) => ({ id, file, mimeType, size, ...dimensions })), texts, errors, warnings }, null, 2))
      return !errors.length
    } finally { await close() }
  } catch (error) {
    if (!json) throw error
    console.log(JSON.stringify({ ok: false, written: false, dryRun, target, documents: [], files: [], texts: [], errors: [{ message: error instanceof Error ? error.message : String(error) }], warnings: [] }, null, 2))
    return false
  }
}

/** Deletes documents one by one. Checks all ids first, and stops at a document that another one refers to. */
export async function contentDelete(ids: string[], getConfig: () => Promise<ResolvedConfig>): Promise<void> {
  if (!ids.length) throw new Error('Give the id of a document, for example: npx iku-cms content:delete page-about')
  const config = await getConfig()
  const env = readEnv()
  console.log([...describeTarget(targetOf(env)), ''].join('\n'))
  const cms = await createCms(config, { env })
  try {
    const found = await cms.content.getMany(ids)
    const unknown = ids.filter((id) => !found.has(id))
    if (unknown.length) throw new Error(`There is no document ${unknown.map((id) => `"${id}"`).join(' or ')}. Nothing was deleted`)
    for (const id of new Set(ids)) {
      await cms.content.remove(id).catch((error) => { throw new Error(`"${id}" was not deleted. ${error instanceof Error ? error.message : error}. Remove that reference first`) })
      console.log(`  ${id}  deleted`)
    }
    console.log('\nIs there still a file for it? Then remove that too, or `content:apply` makes the document again')
  } finally { cms.db.close() }
}
