import { AppError } from '../core/errors.js'
import type { GroqParams } from '../core/groq.js'
import type { CurrentUser } from '../core/schema/index.js'
import { createBudget, timed } from './budget.js'
import type { Cms } from './cms.js'

const GROQ_MS = 3000
/** More than a batch of the studio sends at once. */
const MAX_WAITING = 50
const BUSY = 'Your queries take too much time. Try again in a minute.'
/** GROQ of one person per minute, in milliseconds: in the studio, through the assistant and with all their keys together. */
const queries = createBudget(20_000, BUSY)
const lines = new Map<string, { last: Promise<unknown>; waiting: number }>()

/** GROQ that someone sends, so not from the code of the site. One at a time for each person, so that the budget holds for many at once too. */
export async function groqFor<T = any>(cms: Cms, user: Pick<CurrentUser, 'id'>, query: string, params?: GroqParams, options?: Omit<NonNullable<Parameters<Cms['groq']>[2]>, 'maxMs'>): Promise<T> {
  const line = lines.get(user.id) ?? { last: Promise.resolve(), waiting: 0 }
  if (line.waiting >= MAX_WAITING) throw new AppError(429, 'rate_limited', BUSY)
  lines.set(user.id, line)
  line.waiting++
  const work = () => timed([[queries, user.id]], () => cms.groq<T>(query, params, { ...options, maxMs: GROQ_MS }))
  const turn = line.last.then(work, work)
  line.last = turn
  try { return await turn } finally { if (!--line.waiting) lines.delete(user.id) }
}
