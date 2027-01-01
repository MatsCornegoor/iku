import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { type GeneratedTypes, generateTypes, type SourceFile } from '../typegen/index.js'
import { findConfig, loadConfig } from './load-config.js'

const SKIP = /^(?:\..*|node_modules|dist|out|build|coverage|public)$/
const SOURCE = /(?<!\.d|\.test|\.spec)\.[cm]?[jt]sx?$/

/** The source files of a project, without tests, packages and builds. */
export async function readSources(root: string, except?: string): Promise<SourceFile[]> {
  const paths: string[] = []
  const visit = async (directory: string): Promise<void> => {
    await Promise.all((await readdir(directory, { withFileTypes: true })).map(async (entry) => {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) { if (!SKIP.test(entry.name)) await visit(path) } else if (entry.isFile() && SOURCE.test(entry.name) && path !== except) paths.push(path)
    }))
  }
  await visit(root)
  return Promise.all(paths.sort().map(async (path) => ({ path: relative(root, path).split(sep).join('/'), text: await readFile(path, 'utf8') })))
}

/** The folder of the project that a config belongs to. */
export function projectRoot(config: string): string {
  let root = dirname(config)
  while (!existsSync(join(root, 'package.json')) && dirname(root) !== root) root = dirname(root)
  return existsSync(join(root, 'package.json')) ? root : dirname(config)
}

export interface TypesResult extends GeneratedTypes { /** The generated file. */ file: string; root: string; /** Whether the file was different, or not there. */ changed: boolean }

/** Writes `iku-types.ts` next to the config, or only compares it with `check`. */
export async function writeTypes({ config: given, out, check = false }: { config?: string; out?: string; check?: boolean } = {}): Promise<TypesResult> {
  const config = findConfig(given)
  const file = out ? resolve(out) : join(dirname(config), 'iku-types.ts')
  const root = projectRoot(config)
  const [resolved, files] = await Promise.all([loadConfig(given), readSources(root, file)])
  const result = generateTypes(resolved, files)
  const before = existsSync(file) ? await readFile(file, 'utf8') : undefined
  // Git may have changed the line endings.
  const changed = before?.replaceAll('\r\n', '\n') !== result.text
  if (changed && !check) await writeFile(file, result.text)
  return { ...result, file, root, changed }
}

/** Prints the result. Gives the exit code: 1 for mistakes in queries, 2 when `check` finds an outdated file. */
export function reportTypes({ file, root, changed, problems, queries, untyped }: TypesResult, check = false): number {
  const shown = (path: string) => relative(process.cwd(), resolve(root, path))
  for (const p of problems) console.error(`${shown(p.file)}:${p.line}  ${p.level}: ${p.message}`)
  if (untyped.length) console.log(`${untyped.length === 1 ? 'The result of 1 query stays' : `The results of ${untyped.length} queries stay`} any, because TypeScript does not see their exact text (first: ${shown(untyped[0].file)}:${untyped[0].line}). Use defineQuery('…') instead of groq\`…\` or texts joined with +`)
  const errors = problems.filter((p) => p.level === 'error').length
  if (check && changed) console.error(`${shown(file)} is out of date. Run npx iku-cms types`)
  else console.log(`${check || !changed ? 'Up to date:' : 'Wrote'} ${shown(file)}, with ${queries} ${queries === 1 ? 'query' : 'queries'}${errors ? ` and ${errors} ${errors === 1 ? 'mistake' : 'mistakes'}` : ''}`)
  return errors ? 1 : check && changed ? 2 : 0
}
