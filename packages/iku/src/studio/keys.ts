import { isObject, randomKey } from '../core/paths.js'
import { initialValueOf, type SchemaType } from '../core/schema/index.js'

export const newItem = (member: SchemaType) => ({ ...initialValueOf(member), _type: member.name, _key: randomKey() })

/** Copies need fresh keys all the way down, or edits would hit both items. */
export function withNewKeys(value: any): any {
  if (Array.isArray(value)) return value.map(withNewKeys)
  if (!isObject(value)) return value
  // Marks in rich text point at markDefs by key, so blocks keep their inner keys.
  if (value._type === 'block') return { ...value, _key: randomKey() }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === '_key' ? randomKey() : withNewKeys(v)]))
}
