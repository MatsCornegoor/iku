/** Words for the messages about a folder: what was probably meant, and how to write something. */
import { isObject } from '../../core/paths.js'
import type { SchemaType } from '../../core/schema/index.js'

/** What is wrong, and what to do about it. */
export interface Fault { message: string; fix: string }

export const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(', ')
export const short = (value: unknown) => {
  const text = JSON.stringify(value) ?? ''
  return text.length > 60 ? `${text.slice(0, 60)}…` : text
}

/** How many letters have to change to make one of the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const before = row
    row = [i]
    for (let j = 1; j <= b.length; j++) row.push(Math.min(row[j - 1] + 1, before[j] + 1, before[j - 1] + Number(a[i - 1] !== b[j - 1])))
  }
  return row[b.length]
}

/** The name that was probably meant. */
function nearest(name: string, names: string[]): string | undefined {
  const [best] = names.map((n) => ({ n, d: distance(name.toLowerCase(), n.toLowerCase()) })).sort((a, b) => a.d - b.d)
  return best && best.d <= Math.ceil(name.length / 3) ? best.n : undefined
}
export const meant = (name: string, names: string[]) => {
  const found = nearest(name, names)
  return found ? `Did you mean "${found}"? ` : ''
}

/** The values a field can be chosen from, if it has those. */
export const optionsOf = (type: SchemaType) => type.options.list?.map((o: any) => (isObject(o) ? o.value : o)) as unknown[] | undefined
export const notAnOption = (value: unknown, options: unknown[]): [message: string, fix: string] =>
  [`${short(value)} is not one of the options`, `Use one of: ${options.map((v) => JSON.stringify(v)).join(', ')}`]

const MARKDOWN_EXAMPLE = '{ "_markdown": "Text with **bold** words" }'

/** How a value of this type is written. */
export function example(type: SchemaType): string {
  switch (type.kind) {
    case 'number': return 'a number, without quotes'
    case 'boolean': return 'true or false, without quotes'
    case 'date': return '"2026-01-31"'
    case 'datetime': return '"2026-01-31T09:00:00.000Z"'
    case 'slug': return '{ "_type": "slug", "current": "lower-case-words" }'
    case 'geopoint': return '{ "_type": "geopoint", "lat": 52.37, "lng": 4.9 }'
    case 'reference': return `{ "_type": "reference", "_ref": "the _id of a ${type.to.join(' or ')}" }`
    case 'image': return '{ "_type": "image", "asset": "./images/example.jpg" }'
    case 'file': return '{ "_type": "file", "asset": "./files/example.pdf" }'
    case 'array': {
      if (type.of.some((m) => m.kind === 'block')) return `${MARKDOWN_EXAMPLE}, or a list of blocks`
      const items = type.of.map((m) => (m.kind === 'object' ? `{ "_type": "${m.name}", … }` : example(m)))
      return `a list: [${items.join(' | ')}]`
    }
    case 'block': return MARKDOWN_EXAMPLE
    case 'object': return `{ ${type.fields.map((f) => `"${f.name}": …`).join(', ')} }`
    default: return '"text"'
  }
}
