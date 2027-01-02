/** What a query needs to put documents and files in the place of references, within limits. */
import type { Db } from '../db.js'
import { badRequest } from '../errors.js'
import { isObject } from '../paths.js'
import type { Json } from './types.js'

/** How much `expand` may add to one answer. */
export interface ExpandLimits {
  /** Parts in one path. */
  depth: number
  /** References followed, each time they appear. */
  references: number
  /** Characters of JSON. */
  size: number
}
/**
 * For visitors, who choose the paths themselves. A list of 200 posts with their author, categories and
 * related posts stays far below this, while documents that refer to each other multiply with every step.
 */
export const PUBLIC_EXPAND: ExpandLimits = { depth: 6, references: 5000, size: 5_000_000 }
/** The fields that `toContent` adds to each document, roughly. */
const SYSTEM_SIZE = 300

export interface Slot { ref: Json; replace: (value: unknown) => void }
/** One at a time, so that counting them can stop halfway. */
export function* referencesAt(root: Json, path: string[]): Generator<Slot> {
  const [head, ...rest] = path
  const child = root?.[head]
  function* visit(value: unknown, replace: (v: unknown) => void): Generator<Slot> {
    if (Array.isArray(value)) for (const [i, item] of value.entries()) yield* visit(item, (v) => { value[i] = v })
    else if (!isObject(value)) return
    else if (rest.length) yield* referencesAt(value, rest)
    else if (typeof value._ref === 'string') yield { ref: value, replace }
  }
  yield* visit(child, (v) => { root[head] = v })
}

/** Counts what is added, and refuses to go on above the limits. */
export function counter(limits?: ExpandLimits) {
  const used = { references: 0, size: 0 }
  return (kind: keyof typeof used, amount: number) => {
    used[kind] += amount
    if (limits && used[kind] > limits[kind]) {
      throw badRequest('This "expand" gives too much at once. Use a lower "limit", or fewer and shorter paths')
    }
  }
}

/** How long published documents are, without reading them. */
export async function publishedSizes(db: Db, ids: string[], open: (id: string, type: string) => boolean): Promise<Map<string, number>> {
  const { rows } = await db.execute(
    'SELECT id, doc_type, length(published_json) AS size FROM documents WHERE published_json IS NOT NULL AND id IN (SELECT value FROM json_each(?))',
    [JSON.stringify([...new Set(ids)])])
  const visible = rows.filter((r) => open(String(r.id), String(r.doc_type)))
  return new Map(visible.map((r) => [String(r.id), Number(r.size) + SYSTEM_SIZE]))
}

/** Changes the value itself. */
export async function resolveAssets(db: Db, value: unknown, use?: (size: number) => void): Promise<void> {
  const holders: Json[] = []
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk)
    else if (isObject(node)) {
      if (isObject(node.asset) && typeof node.asset._ref === 'string') holders.push(node)
      Object.values(node).forEach(walk)
    }
  }
  walk(value)
  const ids = [...new Set(holders.map((h) => h.asset._ref as string))]
  if (!ids.length) return
  const { rows } = await db.execute(`SELECT * FROM media_assets WHERE id IN (${ids.map(() => '?').join(', ')})`, ids)
  const assets = new Map(rows.map((r) => [String(r.id), r]))
  if (use) {
    const sizes = new Map(rows.map((r) =>
      [String(r.id), JSON.stringify([r.public_url, r.mime_type]).length + String(r.meta_json ?? '').length]))
    for (const holder of holders) use(sizes.get(holder.asset._ref) ?? 0)
  }
  for (const holder of holders) {
    const row = assets.get(holder.asset._ref)
    if (!row) continue
    const meta = JSON.parse(String(row.meta_json ?? '{}'))
    holder.asset = { ...holder.asset, url: row.public_url, mimeType: row.mime_type, size: row.size_bytes, ...meta }
  }
}
