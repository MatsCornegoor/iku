/** Turns a document from a file into what the database holds, and reports everything that does not fit its type. */
import { type Json, MAX_BYTES } from '../../core/content-store.js'
import { isDay, isMoment } from '../../core/dates.js'
import { isObject, type Path, pathToString } from '../../core/paths.js'
import { memberOf, type SchemaType } from '../../core/schema/index.js'
import { isTranslated, type Translations } from '../../core/translations.js'
import { example, type Fault, meant, notAnOption, optionsOf, quoted, short } from './advice.js'
import { accepts } from './files.js'
import { createNotes, keyOf, type Notes } from './notes.js'
import { buildBlock, buildMarkdown, MARKDOWN } from './rich-text.js'
import type { ContentFile, ContentProblem, FolderDocument } from './types.js'

interface Source {
  file: string; errors: ContentProblem[]; translations: Translations | null
  readFile: (path: string) => ContentFile | Fault
}
/** The notes of this document, and what it needs from outside. */
type Work = Notes & Pick<Source, 'translations' | 'readFile'>
/** A value in a file, and where it is. A `member` is an item of a list, which has a `_key` and the name of its type. */
interface Written { type: SchemaType; value: unknown; path: Path; member?: boolean }

export function buildDocument(source: Json, type: SchemaType, { file, errors, translations, readFile }: Source): FolderDocument {
  const notes = createNotes(file, source._id, errors)
  const content: Json = { _type: source._type, ...(build({ ...notes, translations, readFile }, { type, value: source, path: [] }) as Json) }
  if (isTranslated(translations, type.name)) setLanguage(notes, content, translations!)
  if (Buffer.byteLength(JSON.stringify(content)) > MAX_BYTES) notes.fail([], 'This document is larger than 2 MB', 'Split it into several documents')
  const { references, assets, texts, failed } = notes
  return { id: source._id, type: type.name, file, content, references, assets, texts, failed, locate: (path) => notes.locate(content, path) }
}

function setLanguage({ fail }: Notes, content: Json, { languages, defaultLanguage }: Translations) {
  const { language, translationGroup } = content
  const ids = languages.map((l) => l.id)
  const fix = `Use one of: ${quoted(ids)}`
  if (language === undefined && translationGroup !== undefined) fail(['language'], 'A translation needs a "language"', fix)
  else if (language !== undefined && !ids.includes(language)) fail(['language'], `"${language}" is not one of the languages of this site`, fix)
  content.language ??= defaultLanguage
}

/** Gives the value as it is stored, or undefined when it is empty or wrong. */
function build(work: Work, written: Written): unknown {
  const { type, value, path, member } = written
  if (value === undefined || value === null) return undefined
  const wrong = (what: string) => work.expected(type, value, path, what)
  const options = optionsOf(type)
  if (options && type.kind !== 'array' && !options.includes(value)) return work.fail(path, ...notAnOption(value, options))

  switch (type.kind) {
    case 'number': return typeof value === 'number' ? value : wrong('a number')
    case 'boolean': return typeof value === 'boolean' ? value : wrong('true or false')
    case 'date': return typeof value === 'string' && isDay(value) ? value : wrong('a date')
    case 'datetime': return typeof value === 'string' && isMoment(value) ? value : wrong('a date and time')
    case 'slug': return buildSlug(work, written)
    case 'geopoint': return buildGeopoint(work, written)
    case 'reference': return buildReference(work, written)
    case 'image': case 'file': return buildAsset(work, written)
    case 'object': case 'document': {
      if (!isObject(value)) return wrong('an object')
      if (type.kind === 'object' && !hasType(work, written, type.name, 'object')) return
      const own = type.kind === 'document' ? ['_id'] : []
      const named = member || typeof value._type === 'string'
      return { ...(named && { _type: value._type ?? type.name }), ...buildFields(work, type, value, path, own) }
    }
    case 'array': return buildList(work, written)
    case 'block': return isObject(value) ? buildBlock(work, type, value, path, memberBuilder(work)) : wrong('a block of text')
    default: return typeof value === 'string' ? value : wrong('text')
  }
}
const memberBuilder = (work: Work) => (type: SchemaType, value: unknown, path: Path) => build(work, { type, value, path, member: true })

/** Whether an object has one of these names as its `_type`, or none. The first is the right one. */
function hasType({ fail }: Work, { type, value, path }: Written, ...names: string[]): boolean {
  if (!isObject(value) || value._type === undefined || names.includes(value._type as string)) return true
  fail([...path, '_type'], `The _type should be "${names[0]}" here, and not ${short(value._type)}`, `Write ${example(type)}`)
  return false
}

/** Reports everything in an object but these keys. */
function only({ fail }: Work, { type, value, path, member }: Written, ...names: string[]) {
  const allowed = ['_type', ...(member ? ['_key'] : []), ...names]
  for (const key of Object.keys(value as object)) {
    if (!allowed.includes(key)) fail([...path, key], `"${key}" does not belong in a ${type.kind}`, `Write ${example(type)}`)
  }
}

/** The fields of a type, and nothing else. `own` are the keys that were handled already. */
function buildFields(work: Work, type: SchemaType, value: Json, path: Path, own: string[]): Json {
  const names = type.fields.map((f) => f.name)
  const known = ['_type', ...own, ...names, ...(typeof path.at(-1) === 'number' ? ['_key'] : [])]
  const possible = [...own.filter((n) => !n.startsWith('_')), ...names]
  for (const key of Object.keys(value)) if (!known.includes(key)) reportField(work, type, [...path, key], key, possible)
  const done: Json = {}
  for (const field of type.fields) {
    const child = build(work, { type: field.type, value: value[field.name], path: [...path, field.name] })
    if (child !== undefined) done[field.name] = child
  }
  return done
}

function reportField({ fail, translations }: Work, type: SchemaType, path: Path, key: string, names: string[]) {
  const isDocument = type.kind === 'document'
  let advice = meant(key, names)
  if (/^_(rev|createdAt|updatedAt|publishedAt|key)$/.test(key)) advice = 'Leave it out: it is filled in by itself. '
  else if ((key === 'language' || key === 'translationGroup') && isDocument) {
    const others = translations ? `. Types that have them: ${translations.types.join(', ')}` : ''
    advice = `Leave it out: "${type.name}" has no translations${others}. `
  }
  const fields = names.length ? `The fields are: ${names.join(', ')}` : 'It has no fields of its own'
  fail(path, `"${key}" is not a field of ${isDocument ? 'the type ' : ''}"${type.name}"`, `${advice}${fields}`)
}

function buildSlug(work: Work, written: Written) {
  const { type, value, path } = written
  if (!isObject(value) || typeof value.current !== 'string') return work.expected(type, value, path, 'a slug')
  const { current } = value
  if (!hasType(work, written, 'slug')) return
  only(work, written, 'current')
  if (!/[\s?#]/.test(current)) return { _type: 'slug', current }
  const fix = 'Use no spaces, question marks or #: "lower-case-words"'
  return work.fail([...path, 'current'], `${short(current)} cannot be part of an address`, fix)
}

function buildGeopoint(work: Work, written: Written) {
  const { type, value, path } = written
  const { lat, lng, alt } = isObject(value) ? value : {}
  if (typeof lat !== 'number' || typeof lng !== 'number' || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return work.expected(type, value, path, 'a place on the map')
  }
  if (!hasType(work, written, 'geopoint')) return
  only(work, written, 'lat', 'lng', 'alt')
  if (alt !== undefined && alt !== null && typeof alt !== 'number') work.fail([...path, 'alt'], `Expected a number, and found ${short(alt)}`, 'Write a number, without quotes')
  return { _type: 'geopoint', lat, lng, ...(typeof alt === 'number' && { alt }) }
}

function buildReference(work: Work, written: Written) {
  const { type, value, path, member } = written
  if (!isObject(value) || typeof value._ref !== 'string' || !value._ref) return work.expected(type, value, path, 'a reference')
  const name = member ? type.name : 'reference'
  if (!hasType(work, written, name, 'reference')) return
  only(work, written, '_ref', '_weak')
  const weak = type.weak || value._weak === true
  work.references.push({ path: pathToString(path), id: value._ref, to: type.to, weak })
  return { _type: name, _ref: value._ref, ...(weak && { _weak: true }) }
}

function buildAsset(work: Work, written: Written) {
  const { type, value, path, member } = written
  const isImage = type.kind === 'image'
  if (!isObject(value)) return work.expected(type, value, path, isImage ? 'an image' : 'a file')
  const name = member ? type.name : type.kind
  if (!hasType(work, written, name, type.kind)) return
  const found = findAsset(work, type, value, path)
  if (!found) return
  const { id, file } = found
  const done: Json = { _type: name, ...(id && { asset: { _type: 'reference', _ref: id } }), ...(isImage && buildCut(work, value, path)) }

  // Without a field for it, the text is kept with the file, where the studio has it too.
  const alone = isImage && 'alt' in value && !type.fields.some((f) => f.name === 'alt')
  const { alt, ...rest } = value
  const text = typeof alt === 'string' ? alt.trim() : ''
  if (alone && typeof alt !== 'string' && alt !== null) work.fail([...path, 'alt'], `Expected text, and found ${short(alt)}`, 'Write "text"')
  if (alone && text && id) work.texts.push({ asset: id, alt: text, path: pathToString([...path, 'alt']) })
  if (file && text) file.alt ??= text
  return { ...done, ...buildFields(work, type, alone ? rest : value, path, isImage ? ['asset', 'hotspot', 'crop'] : ['asset']) }
}

/** The file of an image or file field: from the folder, or by its id in the library. Undefined when the field is empty. */
function findAsset(work: Work, type: SchemaType, value: Json, path: Path): { id?: string; file?: ContentFile } | undefined {
  const { asset } = value
  const at = [...path, 'asset']
  const use = (id: string, own: boolean) => { work.assets.push({ id, path: pathToString(at), image: type.kind === 'image', own }) }
  if (typeof asset === 'string') {
    const file = work.readFile(asset)
    if ('message' in file) work.fail(at, file.message, file.fix)
    else if (!accepts(type, file)) {
      work.fail(at, `"${asset}" is of type ${file.mimeType}, which this field does not take`, `Use ${type.options.accept ?? 'an image'}`)
    } else { use(file.id, true); return { id: file.id, file } }
    return {}
  }
  if (isObject(asset) && typeof asset._ref === 'string') { use(asset._ref, false); return { id: asset._ref } }
  if (asset !== undefined && asset !== null) { work.expected(type, asset, at, 'the path of a file'); return {} }
  if (Object.keys(value).every((k) => k.startsWith('_'))) return
  work.fail(path, `There is no "asset" with the ${type.kind}`, `Write ${example(type)}`)
  return {}
}

/** Which part of an image to show. */
function buildCut({ fail }: Work, value: Json, path: Path): Json {
  const done: Json = {}
  for (const [name, sides, usual, more] of [['hotspot', ['x', 'y'], 0.5, ['width', 'height']], ['crop', ['top', 'bottom', 'left', 'right'], 0, []]] as const) {
    const part = value[name]
    if (part === undefined || part === null) continue
    const fix = `Write { ${sides.map((s) => `"${s}": ${usual}`).join(', ')} }, with numbers from 0 to 1`
    if (!isObject(part) || !sides.every((s) => typeof part[s] === 'number' && part[s] >= 0 && part[s] <= 1)) { fail([...path, name], `This is not a ${name}`, fix); continue }
    const known: string[] = ['_type', ...sides, ...more]
    for (const key of Object.keys(part)) if (!known.includes(key)) fail([...path, name, key], `"${key}" does not belong in a ${name}`, fix)
    done[name] = part
  }
  return done
}

function buildList(work: Work, { type, value, path }: Written) {
  const block = type.of.find((m) => m.kind === 'block')
  const whole = isObject(value) && MARKDOWN in value
  if (!Array.isArray(value) && !whole) return work.expected(type, value, path, block ? 'rich text' : 'a list')
  const done: unknown[] = []
  for (const [index, item] of (whole ? [value] : value as unknown[]).entries()) {
    const at: Path = whole ? path : [...path, index]
    if (isObject(item) && MARKDOWN in item) { for (const made of buildMarkdown(work, type, item, at)) done.push(made); continue }
    const made = buildItem(work, type, item, at, done)
    if (made !== undefined) done.push(made)
  }
  return whole && !done.length ? undefined : done
}

/** One item of a list. `before` are the ones that are in it already. */
function buildItem(work: Work, type: SchemaType, item: unknown, path: Path, before: unknown[]): unknown {
  const { fail, origin } = work
  const member = memberOf(type, item)
  if (!member) return reportItem(work, type, item, path)
  const options = optionsOf(type)
  if (options && !options.includes(item)) return fail(path, ...notAnOption(item, options))
  const made = build(work, { type: member, value: item, path, member: true })
  if (!isObject(made)) return made

  const key = (item as Json)._key
  const leaveOut = 'Leave it out: it is filled in by itself'
  if (key !== undefined && (typeof key !== 'string' || !key)) fail([...path, '_key'], 'A _key has to be text', leaveOut)
  const keyed = { ...made, _key: typeof key === 'string' && key ? key : keyOf(path) }
  if (before.some((b) => isObject(b) && b._key === keyed._key)) fail([...path, '_key'], `The _key "${keyed._key}" is used twice in this list`, leaveOut)
  return origin(keyed, path)
}

function reportItem({ fail }: Work, type: SchemaType, item: unknown, path: Path): undefined {
  const names = type.of.map((m) => m.name)
  const given = isObject(item) ? item._type : undefined
  if (given !== undefined) {
    return fail([...path, '_type'], `${short(given)} is not allowed in this list`, `${meant(String(given), names)}This list can hold: ${names.join(', ')}`)
  }
  if (isObject(item)) return fail(path, 'This item needs a "_type"', `Add "_type" with one of: ${quoted(names)}`)
  return fail(path, `${short(item)} is not allowed in this list`, `Write ${type.of.map(example).join(', or ')}`)
}
