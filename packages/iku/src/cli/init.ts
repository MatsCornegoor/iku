import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const files = (root: string, app: string): Record<string, string> => ({
  [`${root}iku.config.ts`]: `import { defineConfig, defineField, defineType } from 'iku-cms'

const page = defineType({
  name: 'page', type: 'document',
  fields: [
    defineField({ name: 'title', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'slug', type: 'slug', options: { source: 'title' }, validation: (rule) => rule.required() }),
    defineField({ name: 'body', type: 'array', of: [{ type: 'block' }, { type: 'image' }] }),
  ],
})

/** The content model. \`routes\` says where documents live on the site. */
export default defineConfig({ title: 'My site', types: [page], routes: { page: '' } })
`,
  [`${root}iku.ts`]: `import { createIku } from 'iku-cms/next'
import config from './iku.config'

/** Only import this on the server. */
export const { adminMetadata, adminPage, client, currentUser, fetchContent, getCms, handlers, isPreviewing } = createIku(config)
`,
  [`${root}studio.tsx`]: `'use client'
import { createStudio, mediaTool, presentationTool, structureTool } from 'iku-cms/studio'
import config from './iku.config'
import { plugins } from './plugins'

export default createStudio(config, {
  plugins: [structureTool(), presentationTool(), mediaTool(), ...plugins],
})
`,
  [`${root}plugins/index.ts`]: `import type { PluginOptions } from 'iku-cms/studio'

/** The plugins of this project. Make one with \`definePlugin\` in a file in this folder, and list it here to turn it on. */
export const plugins: PluginOptions[] = []
`,
  [`${app}/admin/[[...path]]/page.tsx`]: `import 'iku-cms/studio.css'
import { adminMetadata, adminPage } from '../../../iku'
import Studio from '../../../studio'

export const metadata = adminMetadata
export default adminPage(Studio)
`,
  [`${app}/api/cms/[...path]/route.ts`]: `import { handlers } from '../../../../iku'

export const { GET, POST, PUT, PATCH, DELETE } = handlers

/** In seconds. The assistant can take a while, where the host allows it. */
export const maxDuration = 300
`,
})

/** Wraps the project's Next.js config in `withIku`. Gives the file, or what to do when it is written in an unusual way. */
async function wrapConfig(directory: string): Promise<{ changed?: string; written?: string; advice?: string }> {
  const file = ['next.config.ts', 'next.config.mjs', 'next.config.js'].find((name) => existsSync(join(directory, name)))
  if (!file) {
    await writeFile(join(directory, 'next.config.ts'), `import { withIku } from 'iku-cms/config'\n\nexport default withIku({})\n`)
    return { written: 'next.config.ts' }
  }
  const source = await readFile(join(directory, file), 'utf8')
  if (source.includes('withIku')) return {}
  const exported = [...source.matchAll(/^export default (\w+);?[ \t]*$/gm)]
  if (exported.length !== 1) return { advice: `Wrap the config in ${file} yourself: import { withIku } from 'iku-cms/config', and export withIku(yourConfig). It keeps other sites from showing your studio in a frame` }
  await writeFile(join(directory, file), `import { withIku } from 'iku-cms/config'\n${source.replace(exported[0][0], () => `export default withIku(${exported[0][1]})`)}`)
  return { changed: file }
}

/** Adds Iku to a Next.js app. Never overwrites a file, and only adds `withIku` to the config of Next.js. */
export async function init(directory = process.cwd()): Promise<{ written: string[]; kept: string[]; changed?: string; advice?: string }> {
  const app = ['src/app', 'app'].find((d) => existsSync(join(directory, d)))
  if (!app) throw new Error('No app folder found. Run this in a Next.js project that uses the App Router')
  const written: string[] = []
  const kept: string[] = []
  for (const [path, content] of Object.entries(files(app.startsWith('src/') ? 'src/' : '', app))) {
    const target = join(directory, path)
    if (existsSync(target)) { kept.push(path); continue }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
    written.push(path)
  }
  const { written: made, ...config } = await wrapConfig(directory)
  return { written: made ? [...written, made] : written, kept, ...config }
}
