/** The files that Iku needs in a Next.js project, and its TypeScript. Nothing is changed. */
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import type { Problem } from './problem.js'

/** Files of the App Router by address, without (groups) and @slots. */
export function appFiles(root: string, kind: 'page' | 'route'): { route: string; file: string }[] | undefined {
  const app = ['app', 'src/app'].map((d) => join(root, d)).find((d) => existsSync(d))
  if (!app) return undefined
  return readdirSync(app, { recursive: true, withFileTypes: true }).filter((f) => !f.isDirectory() && new RegExp(`^${kind}\\.\\w+$`).test(f.name)).map((f) => {
    const folder = relative(app, f.parentPath).split(sep).filter((part) => part && !/^(\(.*\)|@.*)$/.test(part))
    return { route: `/${folder.join('/')}`, file: relative(root, join(f.parentPath, f.name)).split(sep).join('/') }
  })
}

const withoutComments = (code: string) => code.replace(/\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
const ADD = 'Run `npx iku-cms init`: it adds the files that are missing, and leaves the others alone'

export function checkFiles(root: string, plugins: string[] = []): Problem[] {
  const problems: Problem[] = []
  const add = (level: Problem['level'], message: string, fix: string, where?: string) => problems.push({ level, check: 'project', where, message, fix })
  const pages = appFiles(root, 'page')
  if (!pages) { add('error', 'There is no app folder', 'Iku needs the App Router of Next.js. Run this in the folder of your site'); return problems }

  const admin = pages.filter((p) => /^\/admin(\/|$)/.test(p.route))
  if (!admin.some((p) => /^\/admin\/\[\[\.\.\.[^\]]+\]\]$/.test(p.route))) {
    if (admin[0]) add('error', 'The studio needs all addresses under /admin', 'Move this page to admin/[[...path]]/page.tsx', admin[0].file)
    else add('error', 'The page of the studio, app/admin/[[...path]]/page.tsx, is missing', ADD)
  }
  const api = (appFiles(root, 'route') ?? []).filter((r) => r.route.startsWith('/api/cms'))
  const route = api.find((r) => /^\/api\/cms\/\[(\[)?\.\.\.[^\]]+\]\]?$/.test(r.route))
  if (!route) {
    if (api[0]) add('error', 'The studio needs all addresses under /api/cms', 'Move this file to api/cms/[...path]/route.ts', api[0].file)
    else add('error', 'The API route, app/api/cms/[...path]/route.ts, is missing, so the studio and local images do not work', ADD)
  } else {
    const code = withoutComments(readFileSync(join(root, route.file), 'utf8'))
    const missing = /export\s*\*/.test(code) ? [] : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) => !new RegExp(`\\b${m}\\b`).test(code))
    if (missing.length) add(missing.includes('GET') ? 'error' : 'warning', `The API route does not export ${missing.join(', ')}`, 'Write: export const { GET, POST, PUT, PATCH, DELETE } = handlers', route.file)
  }

  const config = ['next.config.ts', 'next.config.mts', 'next.config.mjs', 'next.config.js'].find((f) => existsSync(join(root, f)))
  // Importing it is not enough.
  if (!config || !/\bwithIku\b/.test(withoutComments(readFileSync(join(root, config), 'utf8')).replace(/^\s*import\b[^]*?from\s*['"].*$/gm, ''))) {
    add('warning', config ? 'withIku is not used here. Without it, other sites can show your studio in a frame' : 'There is no next.config.ts with withIku. Without it, other sites can show your studio in a frame',
      `${config ? 'Write' : 'Run `npx iku-cms init`, or make next.config.ts with'}: import { withIku } from 'iku-cms/config', and export default withIku(${config ? 'yourConfig' : '{}'})`, config)
  }
  // The plugin cannot add this file itself, and without it nobody notices that the sitemap is missing.
  if (plugins.includes('seo') && !existsSync(join(root, 'public/sitemap.xml')) && !['app', 'src/app'].some((d) => existsSync(join(root, d)) && readdirSync(join(root, d)).some((f) => /^sitemap\.\w+$/.test(f)))) {
    add('warning', 'The plugin seo() is on, but there is no sitemap', "Make app/sitemap.ts with: export { sitemap as default } from '@/iku'. The README of iku-cms, under \"Search engines\", has the other lines")
  }
  return problems
}

export interface TypeScriptResult { ran: boolean; errors: { where: string; message: string }[]; /** Why there is no answer. */ reason?: string }

/** Runs the project's own TypeScript, without writing anything in the project. */
export async function checkTypeScript(root: string): Promise<TypeScriptResult> {
  const tsconfig = join(root, 'tsconfig.json')
  if (!existsSync(tsconfig)) return { ran: false, errors: [] }
  const { resolve } = createRequire(join(root, 'package.json'))
  let tsc: string
  try { tsc = join(dirname(resolve('typescript/package.json')), 'bin/tsc') } catch { return { ran: false, errors: [], reason: 'TypeScript is not installed' } }

  let project = tsconfig
  let folder: string | undefined
  const remove = () => { if (folder) rmSync(folder, { recursive: true, force: true }) }
  // Next.js makes this file when it first starts. Without it, TypeScript does not know images, CSS and Next.js itself.
  if (!existsSync(join(root, 'next-env.d.ts'))) try {
    const next = dirname(resolve('next/package.json'))
    folder = mkdtempSync(join(tmpdir(), 'iku-check-'))
    process.once('exit', remove)
    await writeFile(join(folder, 'next-env.d.ts'), ['index.d.ts', 'image-types/global.d.ts'].map((f) => `/// <reference path="${join(next, f)}" />\n`).join(''))
    const typeRoots: string[] = []
    for (let at = root; ; at = dirname(at)) { typeRoots.push(join(at, 'node_modules/@types')); if (dirname(at) === at) break }
    project = join(folder, 'tsconfig.json')
    await writeFile(project, JSON.stringify({ extends: tsconfig, compilerOptions: { typeRoots }, files: [join(folder, 'next-env.d.ts')] }))
  } catch { project = tsconfig }

  try {
    const { code, output } = await new Promise<{ code: unknown; output: string }>((done) =>
      execFile(process.execPath, [tsc, '--noEmit', '--incremental', 'false', '--pretty', 'false', '-p', project], { cwd: root, timeout: 120_000, maxBuffer: 50 * 1024 * 1024 }, (error, stdout, stderr) => done({ code: error?.killed ? 'timeout' : error?.code ?? 0, output: stdout + stderr })))
    if (code === 'timeout') return { ran: false, errors: [], reason: 'TypeScript took more than 2 minutes' }
    const found = [...output.matchAll(/^(.+?)\((\d+),\d+\): error TS\d+: (.*)$/gm)]
    const errors = found
      // Made by Next.js, and maybe from before a page was removed.
      .filter(([, file]) => !/(^|[\\/])(\.next[\\/]|next-env\.d\.ts$)/.test(file))
      // These types come with the first start of Next.js.
      .filter(([, , , message]) => !/^Cannot find name '(PageProps|LayoutProps|RouteContext)'/.test(message))
      .map(([, file, line, message]) => ({ where: `${relative(root, join(root, file))}:${line}`, message }))
    if (code && !found.length) return { ran: false, errors: [], reason: `TypeScript could not run: ${output.trim().split('\n')[0] || `exit code ${code}`}` }
    return { ran: true, errors }
  } finally { remove(); process.off('exit', remove) }
}
