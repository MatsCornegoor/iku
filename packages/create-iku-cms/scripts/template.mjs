// Makes the templates from the sites in `apps`, so there is one source for each.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentGuide } from '../../iku/src/cli/agents.ts'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const output = fileURLToPath(new URL('../template', import.meta.url))
const manifest = (path) => JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'))

const README = `# My site

A Next.js website with [Iku](https://www.npmjs.com/package/iku-cms).

\`\`\`sh
npm run dev                                          # the site on http://localhost:3000, the studio on /admin
npm run cms -- user:create --email you@example.com   # another account; prints a password
npm run typecheck                                    # after changing content types: updates src/iku-types.ts and checks the code
npm run build && npm start                           # as visitors see it
\`\`\`
`
const ROWS = `| \`src/iku-types.ts\` | Types of the content. Made by \`npm run typecheck\`: do not edit it |
| \`.env.example\` | Settings: copy it to \`.env\` to connect Turso, file storage, email or Claude |

The database and uploaded files are in \`data\`, which is not in git. Make backups of it.
`

// `next dev` adds these blocks to AGENTS.md. They are already in it, so that starting the site changes no file.
const { writeAgentFiles, writeAgentUpgradeFiles } = createRequire(join(root, 'apps/blank/package.json'))('next/dist/server/lib/generate-agent-files.js')

// Files that are the same in every new project: what they are copied from, or a text. Add others here.
const shared = {
  'next.config.ts': { from: 'apps/blank/next.config.ts' },
  '.env.example': { from: 'apps/demo/.env.example' },
  // Newer versions of Claude Code also read AGENTS.md without this, unless there is a CLAUDE.md in a folder above.
  'CLAUDE.md': '@AGENTS.md\n',
  // npm leaves a file called .gitignore out of a package.
  _gitignore: `node_modules/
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
`,
  // pnpm stops when a package wants to run a script that is not mentioned here. Neither needs it.
  'pnpm-workspace.yaml': `allowBuilds:
  "@parcel/watcher": false
  esbuild: false
`,
}

// The name of the site is filled in where these say "My site" or "Iku Store".
const templates = {
  blank: {
    app: 'apps/blank',
    files: ['src', 'content', 'postcss.config.mjs', 'tsconfig.json'],
    readme: `
| Where | What |
| --- | --- |
| \`src/schemas.ts\` | The content types, with the sections of a page |
| \`src/site/sections.tsx\` | How each section looks |
| \`src/app/[[...slug]]\` | The header and footer, the pages and the 404 page |
| \`src/site/load.ts\` | Which document and language belong to an address |
| \`src/app/globals.css\` | Colours, and the look of rich text |
| \`src/iku.config.ts\`, \`src/studio.tsx\` | Addresses, languages, and how the studio works |
| \`content\` | The first content. \`npm run seed\` puts it on the site, and \`npm run cms -- content:model\` explains how to write it |
${ROWS}`,
  },
  store: {
    app: 'apps/demo',
    files: ['src', 'scripts/seed.ts', 'scripts/images', 'postcss.config.mjs', 'tsconfig.json'],
    readme: `
| Where | What |
| --- | --- |
| \`src/schemas\` | The content types |
| \`src/iku.config.ts\` | Languages, addresses and the name in the studio |
| \`src/studio.tsx\`, \`src/plugins\` | How the studio looks and works |
| \`src/site\`, \`src/app/(site)\` | How the content looks on the site |
| \`src/site/shop.tsx\`, \`cart.tsx\`, \`filter.tsx\`, \`price.ts\` | The example shop. It has a cart, but no checkout |
| \`src/app/globals.css\` | Colours |
| \`src/site/mark.tsx\` | The logo, small in the header and very large in the footer |
| \`scripts/seed.ts\` | The example content. \`npm run seed\` adds it to an empty site |
${ROWS}`,
  },
}

rmSync(output, { recursive: true, force: true })
for (const [name, { app, files, readme }] of Object.entries(templates)) {
  const target = join(output, name)
  const copy = (from, to) => {
    if (!existsSync(join(root, from))) throw new Error(`There is no ${from} any more`)
    mkdirSync(dirname(join(target, to)), { recursive: true })
    cpSync(join(root, from), join(target, to), { recursive: true, filter: (file) => !file.endsWith('.DS_Store') })
  }
  for (const file of files) copy(`${app}/${file}`, file)
  for (const [file, content] of Object.entries(shared)) {
    if (typeof content === 'string') writeFileSync(join(target, file), content)
    else copy(content.from, file)
  }
  writeFileSync(join(target, 'README.md'), README + readme)
  writeFileSync(join(target, 'AGENTS.md'), agentGuide(name))
  writeAgentFiles(target)
  writeAgentUpgradeFiles(target)

  const { scripts: { typecheck, cms, seed }, dependencies, devDependencies: { '@playwright/test': _, fflate: __, ...devDependencies } } = manifest(app)
  writeFileSync(join(target, 'package.json'), `${JSON.stringify({
    name: 'my-site', version: '0.0.0', private: true, type: 'module', engines: { node: '>=22' },
    scripts: { dev: 'next dev', build: 'next build', start: 'next start', typecheck, cms, seed },
    dependencies: { ...dependencies, 'iku-cms': `^${manifest('packages/iku').version}` }, devDependencies,
  }, null, 2)}\n`)
}
