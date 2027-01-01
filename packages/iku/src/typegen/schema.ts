import type { ArrayTypeNode, DocumentSchemaType, ObjectAttribute, ObjectTypeNode, SchemaType as GroqSchema, TypeNode } from 'groq-js'
import type { ResolvedConfig } from '../core/config.js'
import { isTranslated } from '../core/translations.js'
import type { SchemaType } from '../core/schema/index.js'

/** An attribute that is always there, and one that may be missing. */
const has = (value: TypeNode): ObjectAttribute => ({ type: 'objectAttribute', value })
const may = (value: TypeNode): ObjectAttribute => ({ type: 'objectAttribute', value, optional: true })
export const text = (value?: string): TypeNode => ({ type: 'string', ...(value !== undefined && { value }) })
const number: TypeNode = { type: 'number' }
const object = (attributes: Record<string, ObjectAttribute>, dereferencesTo?: string): ObjectTypeNode => ({ type: 'object', attributes, ...(dereferencesTo !== undefined && { dereferencesTo }) })
const array = (of: TypeNode): ArrayTypeNode => ({ type: 'array', of })
const oneOf = (types: TypeNode[]): TypeNode => {
  const of = types.flatMap((t) => (t.type === 'union' ? t.of : [t]))
  return of.length === 1 ? of[0] : { type: 'union', of }
}

/** Following a reference to this gives nothing. Weak references, drafts and hidden types can all lead nowhere. */
export const NOWHERE = ''
const reference = (to: string[], name = 'reference', extra = {}) =>
  oneOf(to.map((target) => object({ _ref: has(text()), _type: has(text(name)), _weak: may({ type: 'boolean' }), ...extra }, target)))

/** The name for an object of the type `name` in a list, where it can be called something else. */
const itemName = (name: string, as: string) => `${name}[${as}]`
export const readItemName = (item: string) => /^(.*)\[(.*)\]$/.exec(item)?.slice(1) as [name: string, as: string] | undefined

/** These are exported by the package, in `core/groq-types.ts`. */
export const SHARED = {
  ImageHotspot: object({ _type: may(text('sanity.imageHotspot')), x: has(number), y: has(number), width: may(number), height: may(number) }),
  ImageCrop: object({ _type: may(text('sanity.imageCrop')), top: has(number), bottom: has(number), left: has(number), right: has(number) }),
}

/** Files, as `core/groq.ts` shows them to queries. */
const asset = (name: string, extra: Record<string, ObjectAttribute>): DocumentSchemaType => ({
  type: 'document', name,
  attributes: {
    _id: has(text()), _type: has(text(name)), _createdAt: has(text()), _updatedAt: has(text()), url: has(text()), mimeType: has(text()), size: has(number), extension: has(text()),
    originalFilename: may(text()), title: may(text()), altText: may(text()), description: may(text()), creditLine: may(text()), tags: may(array(text())), ...extra,
  },
})
const ASSETS = [
  asset('sanity.imageAsset', { metadata: may(object({ dimensions: has(object({ _type: has(text('sanity.imageDimensions')), width: has(number), height: has(number), aspectRatio: has(number) })) })) }),
  asset('sanity.fileAsset', {}),
]

/**
 * The schema of a project in the form that groq-js reads. Every field of your own may be missing:
 * drafts can be incomplete, and older documents can be from before a field or rule was added.
 */
export function groqSchema({ schema, translations }: ResolvedConfig): GroqSchema {
  const named = schema.names.map((name) => ({ name, type: schema.get(name)! }))
  // An alias shares its list of fields with the type it uses, which tells where it came from.
  const shared = new Map(named.toReversed().filter(({ type }) => type.kind === 'object' || type.kind === 'array').map(({ name, type }) => [type.fields, name]))

  /** Named objects as items of a list, by themselves because a type can contain itself. */
  const items = new Map<string, TypeNode>()

  const fieldsOf = (type: SchemaType) => Object.fromEntries(type.fields.filter((f) => !f.private).map((f) => [f.name, may(node(f.type))]))
  const options = (type: SchemaType, plain: TypeNode): TypeNode => {
    const list = Array.isArray(type.options.list) ? type.options.list.map((o: any) => (o !== null && typeof o === 'object' ? o.value : o)).filter((v: unknown) => typeof v === plain.type) : []
    return list.length ? oneOf([...new Set(list)].map((value) => ({ type: plain.type, value }) as TypeNode)) : plain
  }

  /** What is stored. `member` is for items of a list: those have a `_key`, and a `_type` with the name they have there. */
  function node(type: SchemaType, member?: 'member', own = false): TypeNode {
    const name = shared.get(type.fields)
    const extra: Record<string, ObjectAttribute> = member ? { _key: has(text()) } : {}
    if (name && !member && !own) return { type: 'inline', name }
    if (name && member && type.kind === 'object' && !own) {
      const item = itemName(name, type.name)
      if (!items.has(item)) { items.set(item, text()); items.set(item, node(type, member, true)) }
      return { type: 'inline', name: item }
    }
    switch (type.kind) {
      case 'number': return options(type, number)
      case 'boolean': return { type: 'boolean' }
      case 'string': return options(type, text())
      case 'slug': return object({ _type: has(text('slug')), current: may(text()), ...extra })
      case 'geopoint': return object({ _type: has(text(member ? type.name : 'geopoint')), lat: may(number), lng: may(number), alt: may(number), ...extra })
      case 'image': case 'file': return object({
        _type: has(text(member ? type.name : type.kind)), asset: may(reference([type.kind === 'image' ? 'sanity.imageAsset' : 'sanity.fileAsset'])),
        ...(type.kind === 'image' && {
          hotspot: may(SHARED.ImageHotspot), crop: may(SHARED.ImageCrop),
        }),
        ...fieldsOf(type), ...extra,
      })
      case 'reference': return reference([...type.to, NOWHERE], member ? type.name : undefined, extra)
      // A field does not store the name of its type, and neither do all items without a name.
      case 'object': return object({ _type: member && type.name !== 'object' ? has(text(type.name)) : may(text(member ? type.name : name ?? 'object')), ...fieldsOf(type), ...extra })
      case 'array': {
        const list = type.options.list && type.of.length === 1 ? { ...type.of[0], options: { ...type.of[0].options, list: type.options.list } } : undefined
        return array(list ? node(list, 'member') : oneOf(type.of.map((m) => node(m, 'member'))))
      }
      case 'block': return object({
        _type: has(text(type.name)),
        children: has(array(oneOf([object({ _type: has(text('span')), text: has(text()), marks: may(array(text())), _key: has(text()) }), ...type.of.map((m) => node(m, 'member'))]))),
        style: may(oneOf(type.styles.map((s) => text(s.value)))),
        ...(type.lists.length > 0 && { listItem: may(oneOf(type.lists.map((l) => text(l.value)))), level: may(number) }),
        markDefs: may(array(oneOf(type.annotations.map((a) => node(a, 'member'))))),
        ...extra,
      })
      default: return text()
    }
  }

  const schemas: GroqSchema = [
    ...named.filter(({ type }) => type.kind === 'document').map(({ name, type }): DocumentSchemaType => ({
      type: 'document', name,
      attributes: {
        _id: has(text()), _type: has(text(name)), _createdAt: has(text()), _updatedAt: has(text()), _publishedAt: has(oneOf([text(), { type: 'null' }])), _rev: has(text()),
        ...fieldsOf(type),
        ...(isTranslated(translations, name) && type.fields.some((f) => f.name === 'language' && !f.type.options.list) && { language: may(oneOf(translations!.languages.map((l) => text(l.id)))) }),
      },
    })),
    ...named.filter(({ type }) => type.kind !== 'document').map(({ name, type }) => ({ type: 'type' as const, name, value: node({ ...type, name }, undefined, true) })),
  ]
  return [...schemas, ...[...items].map(([name, value]) => ({ type: 'type' as const, name, value })), ...ASSETS]
}
