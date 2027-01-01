// Makes the template from the demo, so there is only one example site to look after.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const demo = join(root, 'apps/demo')
const template = fileURLToPath(new URL('../template', import.meta.url))
const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'))

rmSync(template, { recursive: true, force: true })
mkdirSync(template)
for (const path of ['src', 'scripts/seed.ts', 'scripts/images', 'postcss.config.mjs', 'tsconfig.json', '.env.example']) {
  if (!existsSync(join(demo, path))) throw new Error(`The demo has no ${path} any more`)
  cpSync(join(demo, path), join(template, path), { recursive: true, filter: (file) => !file.endsWith('.DS_Store') })
}

const { dependencies, devDependencies: { '@playwright/test': _, fflate: __, ...devDependencies } } = read('apps/demo/package.json')
writeFileSync(join(template, 'package.json'), `${JSON.stringify({
  name: 'my-site', version: '0.0.0', private: true, type: 'module', engines: { node: '>=22' },
  scripts: { dev: 'next dev', build: 'next build', start: 'next start', typecheck: 'next typegen && tsc', cms: 'iku-cms', seed: 'tsx scripts/seed.ts' },
  dependencies: { ...dependencies, 'iku-cms': `^${read('packages/iku/package.json').version}` }, devDependencies,
}, null, 2)}\n`)
writeFileSync(join(template, 'next.config.ts'), `import type { NextConfig } from 'next'
import { withIku } from 'iku-cms/config'

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Its button would cover the user menu of the studio. Errors still show.
  devIndicators: false,
}

export default withIku(nextConfig)
`)
// npm leaves a file called .gitignore out of a package.
writeFileSync(join(template, '_gitignore'), `node_modules/
.next/
out/
# The database and uploaded files
data/
.env
.env.*
!.env.example
*.tsbuildinfo
next-env.d.ts
.DS_Store
`)
// pnpm stops when a package wants to run a script that is not mentioned here. Neither needs it.
writeFileSync(join(template, 'pnpm-workspace.yaml'), `allowBuilds:
  "@parcel/watcher": false
  esbuild: false
`)
writeFileSync(join(template, 'README.md'), `# Iku Store

A Next.js website with [Iku](https://www.npmjs.com/package/iku-cms).

\`\`\`sh
npm run dev                                          # the site on http://localhost:3000, the studio on /admin
npm run cms -- user:create --email you@example.com   # another account; prints a password
npm run build && npm start                           # as visitors see it
\`\`\`

| Where | What |
| --- | --- |
| \`src/schemas\` | The content types |
| \`src/iku.config.ts\` | Languages, addresses and the name in the studio |
| \`src/studio.tsx\`, \`src/plugins\` | How the studio looks and works |
| \`src/site\`, \`src/app/(site)\` | How the content looks on the site |
| \`src/site/shop.tsx\`, \`cart.tsx\`, \`filter.tsx\`, \`price.ts\` | The example shop. It has a cart, but no checkout |
| \`src/app/globals.css\` | Colours |
| \`.env.example\` | Settings: copy it to \`.env\` to connect Turso, file storage, email or Claude |

The database and uploaded files are in \`data\`, which is not in git. Make backups of it.
`)
