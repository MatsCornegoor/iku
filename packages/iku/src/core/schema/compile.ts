import type {
  AnyDefinition, ArrayMember, DocumentDefinition, FieldDefinition, Kind, NamedDefinition, SchemaType,
} from './types.js'
import type { CurrentUser } from './rule.js'
import { KINDS } from './types.js'

export class SchemaError extends Error {
  constructor(public problems: string[]) {
    super(`Invalid schema:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    this.name = 'SchemaError'
  }
}

export interface Schema {
  documentTypes: SchemaType[]
  /** Of all types, objects and aliases included. */
  names: string[]
  get(name: string): SchemaType | undefined
  getDocument(name: string): SchemaType | undefined
}

const TYPE_NAME = /^[A-Za-z][\w.-]*$/
const FIELD_NAME = /^[A-Za-z_]\w*$/
/** Array members without a name get the one Sanity uses for them. */
const PLAIN: Record<string, string> = { string: 'string', text: 'string', date: 'string', datetime: 'string', url: 'string', email: 'string', number: 'number', boolean: 'boolean' }
export const isPlain = (type: { kind: string }) => type.kind in PLAIN
const isKind = (name: string): name is Kind => (KINDS as readonly string[]).includes(name)

export const startCase = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

const DEFAULT_STYLES = [
  { title: 'Normal', value: 'normal' }, ...[1, 2, 3, 4, 5, 6].map((n) => ({ title: `Heading ${n}`, value: `h${n}` })), { title: 'Quote', value: 'blockquote' },
]
const DEFAULT_LISTS = [{ title: 'Bulleted', value: 'bullet' }, { title: 'Numbered', value: 'number' }]
const DEFAULT_DECORATORS = [
  { title: 'Bold', value: 'strong' }, { title: 'Italic', value: 'em' }, { title: 'Underline', value: 'underline' }, { title: 'Strike', value: 'strike-through' }, { title: 'Code', value: 'code' },
]
const DEFAULT_ANNOTATIONS: (AnyDefinition & { name: string })[] = [{
  name: 'link', type: 'object', title: 'Link',
  fields: [{
    name: 'href', type: 'url', title: 'URL',
    options: { allowRelative: true, schemes: ['http', 'https', 'mailto', 'tel'] },
    validation: (rule) => rule.required(),
  }],
}]

/** Resolves aliases and reports every problem at once, each with the path to the bad definition. */
export function compileSchema(definitions: NamedDefinition[]): Schema {
  const problems: string[] = []
  const byName = new Map<string, NamedDefinition>()
  const compiled = new Map<string, SchemaType>()

  for (const def of definitions) {
    if (!TYPE_NAME.test(def.name ?? '')) problems.push(`"${def.name}" is not a valid type name`)
    else if (isKind(def.name)) problems.push(`"${def.name}" is a built-in type name`)
    else if (byName.has(def.name)) problems.push(`Type "${def.name}" is defined twice`)
    else byName.set(def.name, def)
  }

  function named(name: string): SchemaType | undefined {
    const done = compiled.get(name)
    if (done) return done
    const def = byName.get(name)
    if (!def) return undefined
    return build(def as AnyDefinition & { name: string }, name, name, (type) => compiled.set(name, type))
  }

  function build(def: AnyDefinition | DocumentDefinition, name: string, at: string, register?: (t: SchemaType) => void): SchemaType {
    const d = def as any
    const own = d.validation ? [d.validation] : []

    if (!isKind(d.type)) {
      const base = named(d.type)
      if (!base) problems.push(`${at}: unknown type "${d.type}"`)
      if (base?.kind === 'document') problems.push(`${at}: "${d.type}" is a document; use a reference to it`)
      const type: SchemaType = {
        ...(base ?? shell('string', name)),
        ...Object.fromEntries(Object.entries({
          title: d.title, description: d.description, hidden: d.hidden, readOnly: d.readOnly,
          initialValue: d.initialValue, components: d.components, icon: d.icon,
        }).filter(([, v]) => v !== undefined)),
        options: { ...base?.options, ...d.options },
        validation: [...(base?.validation ?? []), ...own],
      }
      register?.(type)
      return type
    }

    // Register before descending so types can contain themselves. Children are pushed into the
    // existing arrays, which any alias copies made meanwhile share.
    const type: SchemaType = {
      ...shell(d.type, name),
      title: d.title ?? startCase(name), description: d.description, hidden: d.hidden, readOnly: d.readOnly,
      initialValue: d.initialValue, components: d.components, icon: d.icon, validation: own,
      options: d.options ?? {}, groups: d.groups ?? [], fieldsets: d.fieldsets ?? [], rows: d.rows,
      preview: d.preview, orderings: d.orderings ?? [], publicApi: d.publicApi !== false, ai: d.ai !== false, weak: d.weak === true,
    }
    register?.(type)

    if (type.kind === 'object' || type.kind === 'document' || type.kind === 'image' || type.kind === 'file') {
      if (!d.fields?.length && (type.kind === 'object' || type.kind === 'document')) problems.push(`${at}: needs at least one field`)
      const seen = new Set<string>()
      for (const field of (d.fields ?? []) as FieldDefinition[]) {
        const fieldAt = `${at}.${field.name}`
        if (!FIELD_NAME.test(field.name ?? '')) problems.push(`${fieldAt}: invalid field name`)
        if (seen.has(field.name)) problems.push(`${fieldAt}: defined twice`)
        if ((type.kind === 'image' || type.kind === 'file') && ['asset', 'hotspot', 'crop'].includes(field.name)) problems.push(`${fieldAt}: "${field.name}" is reserved`)
        seen.add(field.name)
        const groups = field.group ? [field.group].flat() : []
        for (const g of groups) if (!type.groups.some((x) => x.name === g)) problems.push(`${fieldAt}: unknown group "${g}"`)
        if (field.fieldset && !type.fieldsets.some((x) => x.name === field.fieldset)) problems.push(`${fieldAt}: unknown fieldset "${field.fieldset}"`)
        if (field.private && type.kind !== 'document') problems.push(`${fieldAt}: "private" only works on the fields of a document itself`)
        const compiledField = build(field, field.name, fieldAt)
        type.fields.push({ name: field.name, groups, fieldset: field.fieldset, private: field.private === true, type: { ...compiledField, title: field.title ?? startCase(field.name) } })
      }
    }

    if (type.kind === 'array') {
      if (!d.of?.length) problems.push(`${at}: arrays need "of"`)
      members(d.of ?? [], at, type.of)
      const plain = type.of.filter(isPlain)
      if (plain.length && plain.length < type.of.length) problems.push(`${at}: an array holds either plain values or objects, not both`)
      if (new Set(plain.map((m) => PLAIN[m.kind])).size < plain.length) problems.push(`${at}: two members look the same once stored, for example "string" and "text"`)
      if (type.of.some((m) => m.kind === 'array')) problems.push(`${at}: arrays cannot directly contain arrays; wrap the inner one in an object`)
    }

    if (type.kind === 'block') {
      type.styles.push(...(d.styles ?? DEFAULT_STYLES))
      if (!type.styles.some((s) => s.value === 'normal')) type.styles.unshift({ title: 'Normal', value: 'normal' })
      type.lists.push(...(d.lists ?? DEFAULT_LISTS))
      type.decorators.push(...(d.marks?.decorators ?? DEFAULT_DECORATORS))
      members(d.marks?.annotations ?? DEFAULT_ANNOTATIONS, `${at}.marks`, type.annotations)
      members(d.of ?? [], at, type.of)
    }

    if (type.kind === 'reference') {
      for (const target of [d.to ?? []].flat() as { type: string }[]) {
        if (byName.get(target.type)?.type !== 'document') problems.push(`${at}: reference target "${target.type}" is not a document type`)
        type.to.push(target.type)
      }
      if (!type.to.length) problems.push(`${at}: references need "to"`)
    }
    return type
  }

  function members(defs: ArrayMember[], at: string, into: SchemaType[]) {
    const seen = new Set<string>()
    for (const def of defs) {
      const name = def.name ?? def.type
      if (seen.has(name)) problems.push(`${at}: two members are called "${name}"`)
      seen.add(name)
      const member = build(def, name, `${at}[${name}]`)
      into.push({ ...member, name, title: def.title ?? (isKind(def.type) ? startCase(name) : member.title) })
    }
  }

  for (const name of byName.keys()) named(name)
  if (problems.length) throw new SchemaError(problems)

  const documentTypes = [...compiled.values()].filter((t) => t.kind === 'document')
  return {
    documentTypes,
    names: [...compiled.keys()],
    get: (name) => compiled.get(name),
    getDocument: (name) => documentTypes.find((t) => t.name === name),
  }
}

function shell(kind: Kind, name: string): SchemaType {
  return {
    name, kind, title: startCase(name), validation: [], options: {}, fields: [], groups: [], fieldsets: [], of: [], to: [],
    weak: false, orderings: [], publicApi: true, ai: true, styles: [], lists: [], decorators: [], annotations: [],
  }
}

/** A document without its `private` fields. */
export function withoutPrivate<T extends Record<string, any>>(type: SchemaType | undefined, document: T): T {
  const names = type?.fields.filter((f) => f.private).map((f) => f.name)
  return names?.length ? Object.fromEntries(Object.entries(document).filter(([key]) => !names.includes(key))) as T : document
}

/** The member an array item belongs to. */
export function memberOf(type: SchemaType, item: any): SchemaType | undefined {
  if (item === null || typeof item !== 'object') return type.of.find((m) => PLAIN[m.kind] === typeof item)
  if (item._type) return type.of.find((m) => m.name === item._type)
  // Anonymous objects may be stored without a type.
  return type.of.find((m) => m.name === 'object') ?? (type.of.length === 1 && !isPlain(type.of[0]) ? type.of[0] : undefined)
}

/** Initial value for a new document, object or array item. */
export function initialValueOf(type: SchemaType, context: { currentUser?: CurrentUser } = {}, depth = 0): any {
  const own = typeof type.initialValue === 'function' ? type.initialValue(undefined, context) : structuredClone(type.initialValue)
  if (type.kind !== 'object' && type.kind !== 'document') return own
  const value: Record<string, unknown> = {}
  // The depth limit stops recursive types from expanding forever.
  if (depth < 5) {
    for (const field of type.fields) {
      const initial = initialValueOf(field.type, context, depth + 1)
      if (initial !== undefined) value[field.name] = initial
    }
  }
  Object.assign(value, own)
  return Object.keys(value).length || type.kind === 'document' ? value : undefined
}
