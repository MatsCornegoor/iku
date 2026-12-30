import { AppError } from '../core/errors.js'

const MINUTE = 60_000
interface Window { used: number; until: number }

/**
 * Limits how much someone may use per minute, in requests or in milliseconds of work. Kept in memory:
 * it protects this server, so each instance counts for itself.
 */
export function createBudget(max: number, message: string) {
  const windows = new Map<string, Window>()
  const current = (key: string, now: number): Window => {
    const found = windows.get(key)
    if (found && found.until > now) return found
    // Made-up visitors may not fill the memory.
    if (windows.size >= 10_000) for (const [k, w] of windows) if (w.until <= now || windows.size >= 10_000) windows.delete(k)
    const fresh = { used: 0, until: now + MINUTE }
    windows.set(key, fresh)
    return fresh
  }
  return {
    assert(key: string) { if (current(key, Date.now()).used >= max) throw new AppError(429, 'rate_limited', message) },
    spend(key: string, amount: number) { current(key, Date.now()).used += amount },
  }
}
export type Budget = ReturnType<typeof createBudget>

/** Runs `work` for everyone in `keys`, and counts how long it took. */
export async function timed<T>(budgets: [Budget, string][], work: () => Promise<T>): Promise<T> {
  for (const [budget, key] of budgets) budget.assert(key)
  const start = performance.now()
  try { return await work() } finally { for (const [budget, key] of budgets) budget.spend(key, performance.now() - start) }
}
