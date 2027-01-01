import type { Db } from './db.js'

/** Adds to the count of a key, and gives what it is now. It starts over `windowMs` after the first one. In the database, so it holds across instances. */
export async function countUp(db: Db, key: string, windowMs: number, amount = 1): Promise<number> {
  const now = Date.now()
  const [, { rows }] = await db.batch([
    { sql: 'DELETE FROM login_attempts WHERE reset_at < ?', args: [now] },
    { sql: 'INSERT INTO login_attempts (key, count, reset_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET count = count + excluded.count RETURNING count', args: [key, amount, now + windowMs] },
  ])
  return Number(rows[0].count)
}
