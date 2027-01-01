const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 } as const
type LogLevel = keyof typeof LEVELS

const threshold = () => LEVELS[(process.env.LOG_LEVEL as LogLevel) || 'info'] ?? LEVELS.info

function write(level: Exclude<LogLevel, 'silent'>, event: string, data: Record<string, unknown> = {}) {
  if (LEVELS[level] < threshold()) return
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) =>
    [k, v instanceof Error ? { name: v.name, message: v.message, stack: v.stack, code: (v as any).code } : v]))
  const line = process.env.NODE_ENV === 'production'
    ? JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })
    : `[${level}] ${event} ${Object.keys(fields).length ? JSON.stringify(fields) : ''}`
  // `next dev` shows everything in console.error as an error, in a badge on the page.
  if (process.env.NODE_ENV === 'development' && LEVELS[level] < LEVELS.warn) console.info(line)
  // stderr, so CLI scripts can use stdout for their own output.
  else console.error(line)
}

/** One JSON line per event in production. Set LOG_LEVEL=debug to see every SQL statement. */
export const log = {
  debug: (event: string, data?: Record<string, unknown>) => write('debug', event, data),
  info: (event: string, data?: Record<string, unknown>) => write('info', event, data),
  warn: (event: string, data?: Record<string, unknown>) => write('warn', event, data),
  error: (event: string, data?: Record<string, unknown>) => write('error', event, data),
}
