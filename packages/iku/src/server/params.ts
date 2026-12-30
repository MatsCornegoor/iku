import { z } from 'zod'
import { badRequest } from '../core/errors.js'
import type { QueryOptions } from '../core/query.js'

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()])
const filterShape = z.record(z.string(), z.union([scalar, z.strictObject({
  eq: scalar, ne: scalar, gt: scalar, gte: scalar, lt: scalar, lte: scalar, contains: scalar,
  in: z.array(scalar).max(200), match: z.string(), defined: z.boolean(),
}).partial()]))

/** Reads `filter` (JSON), `order=-publishedAt,title`, `search`, `references`, `limit`, `offset`, `expand`. */
export function readQuery(search: URLSearchParams): QueryOptions & { expand?: string[] } {
  const list = (name: string) => search.get(name)?.split(',').map((v) => v.trim()).filter(Boolean)
  const number = (name: string) => (search.has(name) ? Number(search.get(name)) : undefined)
  let filter: QueryOptions['filter']
  if (search.get('filter')) {
    try {
      filter = filterShape.parse(JSON.parse(search.get('filter')!)) as QueryOptions['filter']
    } catch {
      throw badRequest('"filter" must be a JSON object, for example {"featured":true}')
    }
  }
  return {
    filter,
    search: search.get('search') ?? undefined,
    language: search.get('language') || undefined,
    references: search.get('references') ?? undefined,
    order: list('order')?.map((f) => (f.startsWith('-') ? { field: f.slice(1), direction: 'desc' } : { field: f, direction: 'asc' })),
    limit: number('limit'), offset: number('offset'), expand: list('expand')?.slice(0, 10),
  }
}
