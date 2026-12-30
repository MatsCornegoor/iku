import { AppError } from '../errors.js'
import { isObject } from '../paths.js'
import { initialValueOf, memberOf } from './compile.js'
import type { CurrentUser } from './rule.js'
import type { Conditional, SchemaType } from './types.js'
import { evaluate } from './validate.js'

const sorted = (_key: string, value: unknown) => isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null, sorted) === JSON.stringify(b ?? null, sorted)

interface Side { document: any; parent: any; value: any }

/**
 * Holds people to `readOnly` and `hidden` when they save, as the form can be passed by. A rule that
 * depends on the document has to hold before and after the change, so what the form lets someone do
 * in one go still works. `hidden` only counts when it is about who is looking.
 */
export function assertMayChange(root: SchemaType, before: Record<string, any> | null, after: Record<string, any>, currentUser: CurrentUser): void {
  const holds = (rule: Conditional | undefined, side: Side, user = currentUser) => evaluate(rule, { ...side, currentUser: user })
  /** Closed for this person, and open for an admin. */
  const personal = (rule: Conditional | undefined, side: Side) =>
    typeof rule === 'function' && currentUser.role !== 'admin' && holds(rule, side) && !holds(rule, side, { ...currentUser, role: 'admin' })

  function check(type: SchemaType, old: Side | null, now: Side, name: string): void {
    if (same(old?.value, now.value)) return
    const refuse = () => { throw new AppError(403, 'read_only', name ? `You cannot change "${name}"` : 'You cannot change this document') }
    if (old) {
      // A field that nobody can edit may be filled in once, for example by a plugin.
      if (type.readOnly === true ? old.value != null : holds(type.readOnly, old) && holds(type.readOnly, now)) refuse()
      if (personal(type.hidden, old) && personal(type.hidden, now)) refuse()
    } else if (personal(type.readOnly, now) || personal(type.hidden, now)) {
      // Something new still gets its initial value. One that is calculated, such as a date, cannot be compared.
      if (typeof type.initialValue !== 'function' && !same(now.value, initialValueOf(type, { currentUser }))) refuse()
    }

    if (type.kind === 'array') {
      const items = (value: unknown): any[] => Array.isArray(value) ? value : []
      const known = new Map(items(old?.value).filter((item) => isObject(item) && item._key).map((item) => [item._key, item]))
      for (const item of items(now.value)) {
        const member = memberOf(type, item)
        const previous = isObject(item) ? known.get(item._key as string) : undefined
        if (member) check(member, previous ? { document: old!.document, parent: old!.value, value: previous } : null, { document: now.document, parent: now.value, value: item }, name)
      }
      return
    }
    for (const field of type.fields) {
      const inside = (side: Side): Side => ({ document: side.document, parent: side.value, value: isObject(side.value) ? side.value[field.name] : undefined })
      check(field.type, old && inside(old), inside(now), field.name)
    }
  }
  check(root, before && { document: before, parent: undefined, value: before }, { document: after, parent: undefined, value: after }, '')
}

/** Taking a document away is a change too. */
export function assertMayRemove(root: SchemaType | undefined, document: Record<string, any>, currentUser: CurrentUser): void {
  const closed = (user: CurrentUser) => evaluate(root?.readOnly, { document, parent: undefined, value: document, currentUser: user })
  if (currentUser.role !== 'admin' && closed(currentUser) && !closed({ ...currentUser, role: 'admin' })) throw new AppError(403, 'read_only', 'You cannot change this document')
}
