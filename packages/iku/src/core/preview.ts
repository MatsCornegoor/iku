import type { ImageCrop, ImageHotspot } from './image.js'
import { getAt, isObject } from './paths.js'
import type { SchemaType } from './schema/types.js'

export interface Preview { title: string; subtitle?: string; media?: { assetId: string; url?: string; crop?: ImageCrop; hotspot?: ImageHotspot } }

/** Works out title, subtitle and image from a type's `preview`. `lookup` resolves one reference hop. */
export function previewOf(type: SchemaType, value: any, lookup?: (id: string) => any): Preview {
  const select: Record<string, string> = type.preview?.select ?? defaultSelect(type)
  const selection: Record<string, any> = {}
  for (const [key, path] of Object.entries(select)) {
    let current: any = value
    for (const segment of path.split('.').filter(Boolean)) {
      if (isObject(current) && typeof current._ref === 'string') current = lookup?.(current._ref)
      current = getAt(current, [/^\d+$/.test(segment) ? Number(segment) : segment])
    }
    selection[key] = current
  }
  let result: any = selection
  try {
    result = type.preview?.prepare?.(selection) ?? selection
  } catch { /* A broken `prepare` must not take down a whole list. */ }
  const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : undefined)
  return {
    title: text(result.title) || `Untitled ${type.title.toLowerCase()}`,
    subtitle: text(result.subtitle) || undefined,
    media: typeof result.media?.asset?._ref === 'string' ? { assetId: result.media.asset._ref, crop: result.media.crop, hotspot: result.media.hotspot } : undefined,
  }
}

function defaultSelect(type: SchemaType): Record<string, string> {
  if (type.kind === 'image' || type.kind === 'file') {
    const text = type.fields.find((f) => ['alt', 'caption', 'title'].includes(f.name))
    return { title: text?.name ?? 'alt', media: '' }
  }
  const title = ['title', 'name', 'label', 'heading'].find((n) => type.fields.some((f) => f.name === n && f.type.kind === 'string'))
    ?? type.fields.find((f) => f.type.kind === 'string')?.name
  const media = type.fields.find((f) => f.type.kind === 'image')?.name
  return { ...(title && { title }), ...(media && { media }) }
}

/** Where the title of a document is, as far as that is a field of its own. */
export function titlePath(type: SchemaType): string | undefined {
  const own = type.preview?.select?.title
  return own && type.fields.some((f) => f.name === own.split('.')[0] && f.type.kind !== 'reference') ? own : defaultSelect(type).title
}

/** Ids of the documents a preview needs, so lists can fetch them in one query. */
export function previewReferences(type: SchemaType, value: any): string[] {
  return Object.values(type.preview?.select ?? {}).flatMap((path) => {
    const segments = path.split('.')
    return segments.slice(1).flatMap((_, i) => {
      const node = getAt(value, segments.slice(0, i + 1))
      return isObject(node) && typeof node._ref === 'string' ? [node._ref] : []
    })
  })
}

export const slugify = (input: string, maxLength = 96) =>
  input.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').slice(0, maxLength).replace(/^-+|-+$/g, '')
