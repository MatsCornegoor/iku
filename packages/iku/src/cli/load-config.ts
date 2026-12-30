import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import type { ResolvedConfig } from '../core/config.js'

const NAMES = ['iku.config.ts', 'iku.config.tsx', 'iku.config.js', 'iku.config.mjs']

/** Finds and runs the project's config, TypeScript included. */
export async function loadConfig(given?: string): Promise<ResolvedConfig> {
  const file = given ? resolve(given) : ['.', 'src'].flatMap((d) => NAMES.map((n) => resolve(d, n))).find((f) => existsSync(f))
  if (!file || !existsSync(file)) throw new Error(given ? `${given} does not exist` : 'No iku.config.ts found here or in ./src. Run this in your project, or add --config <file>')
  let config = (await tsImport(pathToFileURL(file).href, import.meta.url)).default
  // Projects without "type": "module" get the exports wrapped once more.
  if (config && !config.schema && config.default) config = config.default
  if (!config?.schema?.documentTypes) throw new Error(`${file} has to export the result of defineConfig() as its default`)
  return config
}
