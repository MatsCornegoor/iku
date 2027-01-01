import { isRequired, type SchemaField, type SchemaType } from '../core/schema/index.js'
import type { Cms } from './cms.js'

/** What a field holds, in one line that Claude can write a value from. */
function describe(type: SchemaType, seen: string[] = []): string {
  const field = (f: SchemaField) => `${f.name}${isRequired(f.type) ? '' : '?'}: ${describe(f.type, [...seen, type.name])}`
  const fields = () => (seen.includes(type.name) || seen.length > 5 ? '{ … }' : `{ ${type.fields.map(field).join('; ')} }`)
  const list = type.options.list as (string | number | { value: string | number })[] | undefined
  if (list && type.kind !== 'array') return `one of ${list.map((o) => JSON.stringify(typeof o === 'object' ? o.value : o)).join(' | ')}`
  switch (type.kind) {
    case 'object': return `${type.name && type.name !== 'object' ? `${type.name} ` : ''}${fields()}`
    case 'image': case 'file': return type.fields.length ? `${type.kind} with ${fields()}` : type.kind
    case 'reference': return `reference to ${type.to.join(' | ')}`
    case 'array': return `list of (${type.of.map((t) => describe(t, seen)).join(' | ')})`
    case 'block': {
      const values = (items: { value: string }[]) => items.map((i) => i.value).join(', ') || 'none'
      const annotations = type.annotations.map((a) => describe(a, seen)).join(', ') || 'none'
      return `block (styles: ${values(type.styles)}; lists: ${values(type.lists)}; marks: ${values(type.decorators)}; annotations: ${annotations})`
    }
    default: return type.kind
  }
}

/** Where an editor finds a `private` field. */
export const inStudio = (title?: string) => `in the studio under "${title}"`

/** `forClaude` is without what the assistant cannot use: the command line can write `private` fields. */
export function describeDocument(type: SchemaType, forClaude = false): string {
  const line = (f: SchemaField) => {
    if (forClaude && f.private) return `- ${f.name} (private: only an editor can see or change this, ${inStudio(f.type.title)})`
    const notes = `${isRequired(f.type) ? ' (required)' : ''}${f.type.readOnly === true ? ' (read-only)' : ''}`
    return `- ${f.name}${notes}: ${describe(f.type)}${f.type.description ? `. ${f.type.description}` : ''}`
  }
  return [
    `## ${type.name} (${type.title})`,
    ...(type.description ? [type.description] : []),
    ...type.fields.filter((f) => f.type.hidden !== true).map(line),
  ].join('\n')
}

/** The types that Claude may know about. */
export const openTypes = ({ schema }: Cms['config']) => schema.documentTypes.filter((t) => t.ai)

/** How to write values, and all document types. */
export function contentModel({ config }: Pick<Cms, 'config'>): string {
  const types = openTypes(config)
  return `${VALUES}
${languages(config, types)}
# Document types
${types.map((t) => describeDocument(t, true)).join('\n\n')}`
}

/** Each line of these texts is one line for Claude, however long. */
const VALUES = `# Values
- slug: { "_type": "slug", "current": "lower-case-words" }
- reference: { "_type": "reference", "_ref": "id of an existing document" }
- image and file: { "_type": "image", "asset": { "_type": "reference", "_ref": "id" } }. \
The id is one of a file that the editor added, from find_files or another document.
- date: "2026-01-31"; datetime: "2026-01-31T09:00:00.000Z"
- Objects in a list need "_type" with their name. Keep the "_key" of items that stay; new ones get one by themselves.
- Rich text is a list with blocks: { "_type": "block", "style": "normal", "children": [\
{ "_type": "span", "text": "Hello ", "marks": [] }, { "_type": "span", "text": "world", "marks": ["strong"] }], "markDefs": [] }. \
A list item also has "listItem": "bullet" and "level": 1. \
A link is an entry in markDefs, such as { "_key": "a1", "_type": "link", "href": "https://…" }, with its _key in the marks of the text.`

function languages({ translations }: Cms['config'], types: SchemaType[]): string {
  const translated = types.filter((t) => translations?.types.includes(t.name)).map((t) => t.name)
  if (!translations || !translated.length) return ''
  const all = translations.languages.map((l) => `${l.id} (${l.title})`).join(', ')
  return `
# Languages
These types exist in several languages, one document per language: ${translated.join(', ')}. \
Languages: ${all}. The default is ${translations.defaultLanguage}. \
To translate, use start_translation, which makes a copy to translate, and then update that copy.
`
}
