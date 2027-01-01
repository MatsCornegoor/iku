import { z } from 'zod'
import { isObject, type Path } from '../paths.js'
import { initialValueOf, memberOf, type Schema } from './compile.js'
import { type CurrentUser, type Level, Rule, checkUri, isEmptyValue } from './rule.js'
import type { Conditional, ConditionalContext, SchemaType } from './types.js'

export interface Marker { level: Level; path: Path; message: string }
export interface FoundReference { path: Path; id: string; to: string[]; weak: boolean; asset: boolean }
export interface ValidationResult { markers: Marker[]; references: FoundReference[]; /** The addresses in fields of type url, without hidden ones. */ urls: { path: Path; value: string }[] }

/** The envelope every document must satisfy, drafts included. */
export const envelopeSchema = z.looseObject({
  _type: z.string().min(1),
})

const referenceShape = z.looseObject({ _ref: z.string().min(1) })
const assetShape = z.looseObject({
  asset: referenceShape.optional(),
  hotspot: z.looseObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  crop: z.looseObject({ top: z.number(), bottom: z.number(), left: z.number(), right: z.number() }).optional(),
})
const isDate = (v: string) => !Number.isNaN(Date.parse(v))
const SHAPES: Partial<Record<SchemaType['kind'], z.ZodType>> = {
  string: z.string({ error: 'Expected text' }),
  text: z.string({ error: 'Expected text' }),
  number: z.number({ error: 'Expected a number' }),
  boolean: z.boolean({ error: 'Expected true or false' }),
  date: z.string().refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && isDate(v), 'Expected a date'),
  datetime: z.string().refine((v) => v.includes('T') && isDate(v), 'Expected a date and time'),
  email: z.email('Enter a valid email address'),
  slug: z.looseObject({ current: z.string({ error: 'Expected text' }).max(500).regex(/^[^\s?#]*$/, 'Use no spaces, question marks or #').optional() }, { error: 'Expected a slug: { "_type": "slug", "current": "…" }' }),
  geopoint: z.looseObject({ lat: z.number({ error: 'Enter a latitude' }).min(-90).max(90), lng: z.number({ error: 'Enter a longitude' }).min(-180).max(180), alt: z.number().optional() }),
  reference: referenceShape,
  image: assetShape,
  file: assetShape,
  object: z.looseObject({}, { error: 'Expected an object' }),
  document: z.looseObject({}),
  array: z.array(z.unknown(), { error: 'Expected a list' }),
  block: z.looseObject({
    _key: z.string(),
    style: z.string().optional(),
    children: z.array(z.looseObject({ _type: z.string(), _key: z.string() })),
    markDefs: z.array(z.looseObject({ _type: z.string(), _key: z.string() })).optional(),
  }),
}

export const checkUrl = (value: string, options: SchemaType['options'] = {}): true | string => checkUri(value, { scheme: options.schemes, allowRelative: options.allowRelative })

export const evaluate = (condition: Conditional | undefined, context: ConditionalContext): boolean =>
  typeof condition === 'function' ? !!condition(context) : !!condition

/** Whether a field has to be filled in, as far as its rules say so without a document. */
export const isRequired = (type: SchemaType) => type.validation.some((build) => {
  try { return [build(new Rule())].flat().some((r) => (r as unknown as { isRequired: boolean }).isRequired) } catch { return false }
})

/** Empty, or holding only its initial values. List items always count: someone added them. */
function isUntouched(type: SchemaType, value: unknown): boolean {
  if (isEmptyValue(value)) return true
  if (type.kind !== 'object' || !isObject(value) || '_key' in value) return false
  const initial: Record<string, unknown> = initialValueOf(type) ?? {}
  return Object.entries(value).every(([key, v]) => key === '_type' || JSON.stringify(v) === JSON.stringify(initial[key]))
}

/** Checks structure and rules. Fields hidden by a condition are skipped, as editors cannot fix them. */
export async function validateDocument(
  schema: Schema, document: Record<string, unknown>, currentUser?: CurrentUser,
): Promise<ValidationResult> {
  const markers: Marker[] = []
  const references: FoundReference[] = []
  const urls: ValidationResult['urls'] = []
  const root = schema.getDocument(String(document._type))
  if (!root) return { markers: [{ level: 'error', path: [], message: `Unknown document type "${document._type}"` }], references, urls }

  async function visit(type: SchemaType, value: unknown, path: Path, parent: unknown): Promise<void> {
    if (evaluate(type.hidden, { document, parent, value, currentUser })) return
    let rules: Rule[] = []
    try { rules = type.validation.flatMap((build) => build(new Rule()) ?? []) } catch (error) {
      markers.push({ level: 'error', path, message: `Validation rule failed: ${error instanceof Error ? error.message : error}` })
    }

    if (value !== undefined && value !== null && !(value === '' && type.kind !== 'object')) {
      const parsed = SHAPES[type.kind]?.safeParse(value)
      if (parsed && !parsed.success) {
        for (const issue of parsed.error.issues) markers.push({ level: 'error', path: [...path, ...(issue.path as (string | number)[])], message: issue.message })
        return
      }
      if (type.kind === 'url' && typeof value === 'string') urls.push({ path, value })
      if (type.kind === 'url' && !rules.some((r) => r.uriOptions)) {
        const ok = typeof value === 'string' ? checkUrl(value, type.options) : 'Expected a URL'
        if (ok !== true) markers.push({ level: 'error', path, message: ok })
      }
      if ((type.kind === 'string' || type.kind === 'number') && type.options.list) {
        const allowed = type.options.list.map((o: any) => (isObject(o) ? o.value : o))
        if (!allowed.includes(value)) markers.push({ level: 'error', path, message: `"${value}" is not one of the options` })
      }
    }

    for (const rule of rules) {
      try {
        for (const found of await rule.run(value ?? undefined, { document, parent, path, currentUser })) markers.push({ ...found, path })
      } catch (error) {
        markers.push({ level: 'error', path, message: `Validation rule failed: ${error instanceof Error ? error.message : error}` })
      }
    }

    if (type.kind === 'reference' && isObject(value)) {
      references.push({ path, id: String(value._ref), to: type.to, weak: type.weak, asset: false })
    }
    if ((type.kind === 'image' || type.kind === 'file') && isObject(value) && isObject(value.asset)) {
      references.push({ path, id: String(value.asset._ref), to: [], weak: false, asset: true })
    }

    // An optional object nobody touched is not half-filled in, so its required fields do not apply yet.
    const hasFields = type.fields.length > 0 && (type.kind === 'document' || !isUntouched(type, value))
    if (hasFields) {
      for (const field of type.fields) {
        await visit(field.type, (value as Record<string, unknown>)?.[field.name], [...path, field.name], value)
      }
    }

    if (type.kind === 'array' && Array.isArray(value)) {
      const allowed = type.options.list?.map((o: any) => (isObject(o) ? o.value : o))
      const keys = new Set<string>()
      for (const [index, item] of value.entries()) {
        const itemPath = [...path, isObject(item) && typeof item._key === 'string' ? { _key: item._key } : index]
        if (isObject(item)) {
          if (typeof item._key !== 'string') markers.push({ level: 'error', path: itemPath, message: 'Item has no _key' })
          else if (keys.has(item._key)) markers.push({ level: 'error', path: itemPath, message: 'Duplicate _key' })
          else keys.add(item._key)
        }
        const member = memberOf(type, item)
        if (!member) markers.push({ level: 'error', path: itemPath, message: `"${isObject(item) ? item._type ?? 'object' : typeof item}" is not allowed here` })
        else await visit(member, item, itemPath, value)
        if (allowed && !allowed.includes(item)) markers.push({ level: 'error', path: itemPath, message: `"${item}" is not one of the options` })
      }
    }

    if (type.kind === 'block' && isObject(value)) {
      const block = value as any
      if (block.style && !type.styles.some((s) => s.value === block.style)) markers.push({ level: 'error', path, message: `Style "${block.style}" is not allowed` })
      for (const def of block.markDefs ?? []) {
        const annotation = type.annotations.find((a) => a.name === def._type)
        if (annotation) await visit(annotation, def, [...path, 'markDefs', { _key: def._key }], value)
        else markers.push({ level: 'error', path, message: `Annotation "${def._type}" is not allowed` })
      }
      for (const child of block.children) {
        if (child._type === 'span') continue
        const inline = type.of.find((m) => m.name === child._type)
        if (inline) await visit(inline, child, [...path, 'children', { _key: child._key }], value)
        else markers.push({ level: 'error', path, message: `"${child._type}" is not allowed in text` })
      }
    }
  }

  await visit(root, document, [], undefined)
  return { markers, references, urls }
}
