/** Starts the project itself with `next dev`, on a free port and with a copy of the content, and stops it again. */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { ResolvedConfig } from '../../core/config.js'
import { type Db, openDb } from '../../core/db.js'
import type { Env } from '../../core/env.js'
import { migrate } from '../../core/migrate.js'
import { appFiles } from './project.js'

const START_MS = 90_000
const COPIED = {
  documents: ['id', 'draft_json', 'published_json', 'rev', 'created_at', 'updated_at', 'published_at'],
  doc_refs: ['source_id', 'target_id', 'field_path', 'weak', 'in_draft', 'in_published'],
  media_assets: ['id', 'storage_key', 'public_url', 'mime_type', 'size_bytes', 'meta_json', 'created_at'],
}

/** Only the content: no accounts, sessions or keys. A site that starts brings its tables up to date, and that should not happen to the real database. */
async function copyContent(from: Db, file: string, config: ResolvedConfig): Promise<void> {
  const to = openDb(`file:${file}`)
  try {
    await migrate(to, config.indexedFields)
    for (const [table, columns] of Object.entries(COPIED)) {
      let last = 0
      for (;;) {
        const { rows } = await from.execute(`SELECT rowid AS at, ${columns.join(', ')} FROM ${table} WHERE rowid > ? ORDER BY rowid LIMIT 200`, [last])
        if (rows.length) await to.batch(rows.map((r) => ({ sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, args: columns.map((c) => r[c]) })))
        if (rows.length < 200) break
        last = Number(rows.at(-1)!.at)
      }
    }
  } finally { to.close() }
}

const freePort = () => new Promise<number>((done, fail) => {
  const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => done(port))
  })
})

export interface RunningSite {
  url: string
  /** False for a dev server of this project that was already there. It is used as it is, and not stopped. */
  own: boolean
  /** What went wrong, from the output of Next.js, by the digest that is also on the page. */
  errorFor(digest?: string): string | undefined
  stop(): Promise<void>
}
/** The site does not start. With `fix` when the reason is known. */
export class StartError extends Error { constructor(message: string, readonly fix?: string) { super(message) } }

export async function startSite({ root, config, env, given, db }: { root: string; config: ResolvedConfig; env: Env; /** The environment from before .env was read: Next.js reads those files itself, in its own order. */ given: NodeJS.ProcessEnv; db: Db }): Promise<RunningSite> {
  const { resolve: find } = createRequire(join(root, 'package.json'))
  let next: string
  try { next = join(dirname(find('next/package.json')), 'dist/bin/next') } catch { throw new StartError('Next.js is not installed', 'Install the packages of this project, for example with `npm install`') }
  const written = ['page', 'route'].some((kind) => appFiles(root, kind as 'page')?.some((f) => /\.tsx?$/.test(f.file)))
  // Next.js would install these packages and make this file by itself.
  const absent = written ? ['typescript', '@types/react', '@types/node'].filter((name) => { try { find(`${name}/package.json`); return false } catch { return true } }) : []
  if (absent.length) throw new StartError(`The site was not started, because TypeScript needs ${absent.join(' and ')}`, `Run \`npm install --save-dev ${absent.join(' ')}\``)
  if (written && !existsSync(join(root, 'tsconfig.json'))) throw new StartError('There is no tsconfig.json yet, so the site was not started', 'Start the site once yourself, with `npm run dev`: Next.js then makes this file')

  const folder = mkdtempSync(join(tmpdir(), 'iku-check-'))
  let child: ChildProcess | undefined
  let ended = false
  const signal = (name: NodeJS.Signals) => {
    if (!child?.pid) return
    // Next.js starts processes of its own, which are in the same group.
    try { if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']); else process.kill(-child.pid, name) } catch { /* already gone */ }
  }
  const cleanUp = () => { signal('SIGKILL'); rmSync(folder, { recursive: true, force: true }) }
  // For Ctrl+C and for errors nobody expected.
  process.once('exit', cleanUp)
  const stop = async () => {
    signal('SIGTERM')
    for (let i = 0; i < 30 && child && !ended; i++) await new Promise((done) => setTimeout(done, 100))
    cleanUp()
    process.off('exit', cleanUp)
  }

  try {
    await copyContent(db, join(folder, 'cms.db'), config)
    const port = await freePort()
    const scripts = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts ?? {}
    const bundler = /\bnext dev\b.*(--webpack)\b/.exec(scripts.dev ?? '')?.[1]
    const environment: Record<string, string | undefined> = {
      ...given, LIBSQL_URL: `file:${join(folder, 'cms.db')}`, LIBSQL_AUTH_TOKEN: '', MEDIA_DIR: resolve(env.MEDIA_DIR), ADMIN_EMAIL: '', ADMIN_PASSWORD: '', LOG_LEVEL: 'error',
      IKU_CHECK: root, IKU_CHECK_PID: String(process.pid), IKU_CHECK_FOLDER: folder, NEXT_IGNORE_INCORRECT_LOCKFILE: '1', NO_COLOR: '1', FORCE_COLOR: undefined, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: undefined, PORT: undefined,
      NODE_OPTIONS: `${given.NODE_OPTIONS ?? ''} --import=${new URL('./keep-files.js', import.meta.url).href}`.trim(),
    }
    const server = spawn(process.execPath, [next, 'dev', '-p', String(port), '-H', '127.0.0.1', ...(bundler ? [bundler] : [])], {
      cwd: root, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
      env: environment as NodeJS.ProcessEnv,
    })
    child = server
    let output = ''
    const read = (chunk: Buffer) => { output = (output + stripVTControlCharacters(String(chunk))).slice(-200_000) }
    server.stdout.on('data', read)
    server.stderr.on('data', read)
    server.once('exit', () => { ended = true })
    server.once('error', () => { ended = true })

    const url = `http://127.0.0.1:${port}`
    for (const start = Date.now(); ; await new Promise((done) => setTimeout(done, 100))) {
      if (ended) {
        const running = /Another next dev server is already running[^]*?Local:\s+(http\S+)/.exec(output)?.[1]
        if (running) { await stop(); return { url: running, own: false, errorFor: () => undefined, stop: async () => {} } }
        if (/Another next dev server is already running/.test(output)) throw new StartError('A dev server of this project is already running, so a second one cannot start', 'Add --url with its address, such as --url http://localhost:3000')
        throw new StartError(`The site does not start: ${output.split('\n').map((l) => l.trim()).filter((l) => l && !/^[▲✓-]/.test(l)).slice(0, 4).join(' ') || 'Next.js stopped without a message'}`, 'Run `npm run dev` to see the whole message')
      }
      if (/✓ Ready/.test(output) && await fetch(`${url}/api/cms/health`, { signal: AbortSignal.timeout(START_MS) }).then(() => true, () => false)) break
      if (Date.now() - start > START_MS) throw new StartError(`The site did not start within ${START_MS / 1000} seconds`, 'Start it yourself and use --url, or leave out the pages with --skip-pages')
    }

    const errorFor = (digest?: string) => {
      const blocks = output.split(/^(?=⨯ )/m).filter((b) => b.startsWith('⨯ '))
      const block = digest ? blocks.findLast((b) => b.includes(`digest: '${digest}'`)) : blocks.at(-1)
      if (!block) return undefined
      const at = /\((?:\.\/)?((?!node:|.*node_modules)[^()\s][^\n]*?:\d+):\d+\)$/m.exec(block)?.[1]
      const lines = block.slice(2).split('\n')
      return `${/^\.\.?\//.test(lines[0]) ? lines.slice(0, 2).join(' ') : lines[0]}${at ? ` (${at})` : ''}`
    }
    return { url, own: true, errorFor, stop }
  } catch (error) { await stop(); throw error }
}
