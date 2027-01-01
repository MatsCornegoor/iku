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
export const assertMayChange = (root: SchemaType, before: Record<string, any> | null, after: Record<string, any>, currentUser: CurrentUser): void =>
  compare(root, before, after, currentUser, false)

/**
 * The same for putting a draft online, where `published` is what is there now. Only rules about who
 * someone is count: other changes were fine when they were saved, such as a text from before a lock.
 */
export const assertMayPublish = (root: SchemaType, published: Record<string, any> | null, draft: Record<string, any>, currentUser: CurrentUser): void =>
  compare(root, published, draft, currentUser, true)

function compare(root: SchemaType, before: Record<string, any> | null, after: Record<string, any>, currentUser: CurrentUser, publishing: boolean): void {
  const holds = (rule: Conditional | undefined, side: Side, user = currentUser) => evaluate(rule, { ...side, currentUser: user })
  /** Closed for this person, and open for an admin. */
  const personal = (rule: Conditional | undefined, side: Side) =>
    typeof rule === 'function' && currentUser.role !== 'admin' && holds(rule, side) && !holds(rule, side, { ...currentUser, role: 'admin' })

  function check(type: SchemaType, old: Side | null, now: Side, name: string): void {
    if (same(old?.value, now.value)) return
    const refuse = () => {
      if (publishing) throw new AppError(403, 'read_only', name ? `An admin has to publish this, because "${type.title}" was changed` : 'An admin has to publish this document')
      throw new AppError(403, 'read_only', name ? `You cannot change "${name}"` : 'You cannot change this document')
    }
    if (old) {
      // A field that nobody can edit may be filled in once, for example by a plugin.
      if (!publishing && (type.readOnly === true ? old.value != null : holds(type.readOnly, old) && holds(type.readOnly, now))) refuse()
      if (personal(type.readOnly, old) && personal(type.readOnly, now)) refuse()
      if (personal(type.hidden, old) && personal(type.hidden, now)) refuse()
    } else if (personal(type.readOnly, now) || personal(type.hidden, now)) {
      // Something new still gets its initial value. One that is calculated, such as a date, cannot be compared.
      if (!name || typeof type.initialValue !== 'function' && !same(now.value, initialValueOf(type, { currentUser }))) refuse()
    }

    const checkItems = (of: (value: any) => unknown, typeOf: (item: any) => SchemaType | undefined) => {
      const items = (side: Side | null): any[] => { const list = side && of(side.value); return Array.isArray(list) ? list : [] }
      const known = new Map(items(old).filter((item) => isObject(item) && item._key).map((item) => [item._key, item]))
      for (const item of items(now)) {
        const member = typeOf(item)
        const previous = isObject(item) ? known.get(item._key as string) : undefined
        if (member) check(member, previous ? { document: old!.document, parent: old!.value, value: previous } : null, { document: now.document, parent: now.value, value: item }, name)
      }
    }
    if (type.kind === 'array') return checkItems((value) => value, (item) => memberOf(type, item))
    // Objects in a line of text, and what is behind a link.
    if (type.kind === 'block') {
      checkItems((value) => value?.children, (item) => type.of.find((m) => m.name === item?._type))
      return checkItems((value) => value?.markDefs, (item) => type.annotations.find((m) => m.name === item?._type))
    }
    for (const field of type.fields) {
      const inside = (side: Side): Side => ({ document: side.document, parent: side.value, value: isObject(side.value) ? side.value[field.name] : undefined })
      check(field.type, old && inside(old), inside(now), field.name)
    }
  }
  check(root, before && { document: before, parent: undefined, value: before }, { document: after, parent: undefined, value: after }, '')
}

/** Taking a document away is a change too, and so is adding a version in another language. */
export function assertMayRemove(root: SchemaType | undefined, document: Record<string, any>, currentUser: CurrentUser): void {
  const closed = (user: CurrentUser) => [root?.readOnly, root?.hidden].map((rule) => evaluate(rule, { document, parent: undefined, value: document, currentUser: user }))
  const admin = closed({ ...currentUser, role: 'admin' })
  if (currentUser.role !== 'admin' && closed(currentUser).some((is, i) => is && !admin[i])) throw new AppError(403, 'read_only', 'You cannot change this document')
}
