import type { SanityQueries } from '../index.js'

/** The result type of a query that is listed in `SanityQueries`, and `any` for others. */
export type GroqResult<Query extends string> = Query extends keyof SanityQueries ? SanityQueries[Query] : any
