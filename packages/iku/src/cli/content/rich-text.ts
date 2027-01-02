/** Rich text in a file, as Markdown or as blocks. */
import type { Json } from '../../core/content-store.js'
import { isObject, type Path } from '../../core/paths.js'
import type { SchemaType } from '../../core/schema/index.js'
import { markdownToBlocks } from '../markdown.js'
import { example, quoted, short } from './advice.js'
import { keyOf, type Notes } from './notes.js'

export const MARKDOWN = '_markdown'
const SPAN = 'Write { "_type": "span", "text": "…", "marks": [] }'
const BLOCK_KEYS = ['style', 'listItem', 'level', 'children', 'markDefs']

/** What the parts of one block share. */
interface Block {
  notes: Notes; type: SchemaType
  /** Builds an object inside the text, or what is behind a link. */
  buildMember: (type: SchemaType, value: unknown, path: Path) => unknown
  /** The keys of what is behind the text, which marks can have. */
  keys: string[]
}

const oneOf = (names: string[]) => `Use one of: ${quoted(names) || 'none'}`
const valuesOf = (options: { value: string }[]) => options.map((o) => o.value)

/** The blocks of an item `{ "_markdown": "…" }` in a list. */
export function buildMarkdown({ fail, origin }: Notes, list: SchemaType, item: Json, path: Path): Json[] {
  const markdown = item[MARKDOWN]
  const block = list.of.find((m) => m.kind === 'block')
  if (!block) return fail(path, 'Markdown is only possible in rich text', `Write ${example(list)}`) ?? []
  if (typeof markdown !== 'string' || Object.keys(item).length > 1) {
    return fail(path, `"${MARKDOWN}" has to be text, with nothing next to it`, `Write { "${MARKDOWN}": "Text with **bold** words" }`) ?? []
  }
  const blocks = markdownToBlocks(markdown, block, {
    other: list.of.filter((m) => m !== block),
    key: (place) => keyOf(path, `m${place}`),
    complain: (message, fix) => fail(path, message, fix),
  })
  return blocks.map((b, i) => origin({ ...b, _key: keyOf(path, String(i)) }, path, true))
}

/** Rich text that was written as blocks. */
export function buildBlock(notes: Notes, type: SchemaType, value: Json, path: Path, buildMember: Block['buildMember']) {
  const { fail } = notes
  const block: Block = { notes, type, buildMember, keys: [] }
  for (const key of Object.keys(value)) {
    if (['_type', '_key', ...BLOCK_KEYS].includes(key)) continue
    fail([...path, key], `"${key}" does not belong in a block of text`, `A block has: ${BLOCK_KEYS.join(', ')}`)
  }
  if (value._type !== undefined && value._type !== type.name) {
    return fail([...path, '_type'], `The _type should be "${type.name}" here`, `Write ${example(type)}`)
  }

  const { style = 'normal', listItem, level } = value
  const check = (name: string, given: unknown, options: string[]) => {
    if (!options.includes(given as string)) fail([...path, name], `${short(given)} is not possible here`, oneOf(options))
  }
  check('style', style, valuesOf(type.styles))
  if (listItem !== undefined) check('listItem', listItem, valuesOf(type.lists))
  if (level !== undefined && !(Number.isInteger(level) && level > 0)) {
    fail([...path, 'level'], 'The level of a list item is a whole number from 1', 'Write 1')
  } else if (level !== undefined && listItem === undefined) {
    fail([...path, 'level'], 'A "level" needs a "listItem"', 'Add "listItem": "bullet", or leave out the level')
  }

  const listIn = (name: string): unknown[] => {
    if (value[name] === undefined || Array.isArray(value[name])) return value[name] ?? []
    return fail([...path, name], `Expected a list, and found ${short(value[name])}`, `Write [ … ], or use ${example(type)}`) ?? []
  }
  // The text comes second, as its marks refer to the first.
  const markDefs = listIn('markDefs').flatMap((def, i) => buildMarkDef(block, def, [...path, 'markDefs', i]) ?? [])
  const children = listIn('children').flatMap((child, i) => buildChild(block, child, [...path, 'children', i]) ?? [])
  if (!children.length) fail([...path, 'children'], 'A block needs text', 'Write "children": [{ "_type": "span", "text": "…" }]')
  return { _type: type.name, style, ...(listItem !== undefined && { listItem, level: level ?? 1 }), markDefs, children }
}

/** What is behind a piece of text, such as a link. */
function buildMarkDef({ notes: { fail, origin }, type, buildMember, keys }: Block, def: unknown, path: Path): Json | undefined {
  const annotation = isObject(def) ? type.annotations.find((a) => a.name === def._type) : undefined
  if (!annotation || !isObject(def)) {
    return fail(path, `${short(isObject(def) ? def._type : def)} cannot be put behind text here`, oneOf(type.annotations.map((a) => a.name)))
  }
  const key = def._key
  if (typeof key !== 'string' || !key) {
    return fail(path, 'This needs a "_key", which the marks of the text refer to', 'Add "_key": "a1", and put "a1" in the marks of the text')
  }
  keys.push(key)
  const made = buildMember(annotation, def, path)
  return isObject(made) ? origin({ ...made, _key: key }, path) : undefined
}

/** A piece of text, or an object between the text. */
function buildChild(block: Block, child: unknown, path: Path): Json | undefined {
  const { notes: { fail, origin }, type, buildMember } = block
  const _key = isObject(child) && typeof child._key === 'string' && child._key ? child._key : keyOf(path)
  if (isObject(child) && (child._type === undefined || child._type === 'span')) return buildSpan(block, child, _key, path)
  const member = isObject(child) ? type.of.find((m) => m.name === child._type) : undefined
  if (!member) {
    return fail(path, `${short(isObject(child) ? child._type : child)} is not allowed in text`, oneOf(['span', ...type.of.map((m) => m.name)]))
  }
  const made = buildMember(member, child, path)
  return isObject(made) ? origin({ ...made, _key }, path) : undefined
}

function buildSpan({ notes: { fail }, type, keys }: Block, span: Json, _key: string, path: Path): Json | undefined {
  const { text } = span
  const marks = span.marks ?? []
  if (typeof text !== 'string' || !Array.isArray(marks)) return fail(path, `Expected text, and found ${short(span)}`, SPAN)
  for (const key of Object.keys(span)) {
    if (!['_type', '_key', 'text', 'marks'].includes(key)) fail([...path, key], `"${key}" does not belong in a piece of text`, SPAN)
  }
  const possible = [...valuesOf(type.decorators), ...keys]
  for (const mark of marks) {
    if (possible.includes(mark)) continue
    fail([...path, 'marks'], `${short(mark)} is not possible here`, `Use one of: ${quoted(possible)}. A link goes in markDefs, with its _key here`)
  }
  return { _type: 'span', _key, text, marks }
}
