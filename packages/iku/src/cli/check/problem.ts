export interface Problem {
  /** An error is something visitors or editors run into. A warning may be meant that way. */
  level: 'error' | 'warning'
  check: 'setup' | 'project' | 'types' | 'routes' | 'pages'
  /** A file and line, a document with a field, or an address. */
  where?: string
  message: string
  fix?: string
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const messageOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error)
  // "fetch failed" only says why in its cause.
  const cause = error.cause instanceof Error ? (error.cause as NodeJS.ErrnoException).message || (error.cause as NodeJS.ErrnoException).code : undefined
  return cause && !error.message.includes(cause) ? `${error.message} (${cause})` : error.message
}

export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return groups
}

/** Runs a few at a time. */
export async function inParallel<T>(items: T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values()
  await Promise.all(Array.from({ length: size }, async () => { for (const item of queue) await run(item) }))
}
