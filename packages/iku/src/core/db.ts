import { chmodSync, closeSync, mkdirSync, openSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { type Client, createClient, type InStatement, type ResultSet } from '@libsql/client'
import { log } from './log.js'

export interface Db {
  client: Client
  execute(sql: string, args?: unknown[]): Promise<ResultSet>
  /** Runs all statements in one transaction. */
  batch(statements: { sql: string; args?: unknown[] }[]): Promise<ResultSet[]>
  close(): void
}

async function traced<T>(sql: string, args: unknown, run: () => Promise<T>): Promise<T> {
  const start = performance.now()
  const ms = () => Math.round((performance.now() - start) * 10) / 10
  try {
    const result = await run()
    log.debug('sql', { ms: ms(), sql: sql.replace(/\s+/g, ' ').trim(), args: summarize(args) })
    return result
  } catch (error) {
    log.debug('sql.failed', { ms: ms(), sql: sql.replace(/\s+/g, ' ').trim(), error })
    throw error
  }
}
// Values may be whole documents, password hashes or tokens: log their shape only.
const summarize = (args: unknown) =>
  Array.isArray(args) ? args.map((a) => (typeof a === 'string' ? `text(${a.length})` : a)) : undefined

export function openDb(url: string, authToken?: string): Db {
  if (url.startsWith('file:')) {
    const file = url.slice('file:'.length).split('?')[0]
    mkdirSync(dirname(file), { recursive: true })
    // Holds password hashes and drafts, so it is only for the user that runs the app.
    closeSync(openSync(file, 'a', 0o600))
    // Files from before this, or that were copied. Not possible when the file belongs to someone else.
    try { if (statSync(file).mode & 0o077) chmodSync(file, 0o600) } catch { /* it still works */ }
  }
  const client = createClient({ url, authToken })
  return {
    client,
    execute: (sql, args = []) => traced(sql, args, () => client.execute({ sql, args } as InStatement)),
    batch: (statements) => traced(statements.map((s) => s.sql).join('; '), undefined, () =>
      client.batch(statements.map((s) => ({ sql: s.sql, args: s.args ?? [] })) as InStatement[], 'write')),
    close: () => client.close(),
  }
}

export const isConstraintError = (error: unknown, text: string) =>
  error instanceof Error && /constraint/i.test(`${error.message} ${(error as any).code}`) && error.message.includes(text)
