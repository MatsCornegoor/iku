#!/usr/bin/env node
// Starts a website with Iku: npm create iku-cms my-site
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const HELP = `Usage: npm create iku-cms@latest [folder] -- [options]

  --name "My site"         The name of the site
  --email you@example.com  Makes your account
  --no-example             Leaves the example content out
  --no-install             Only writes the files
  --iku-cms <version>      Another version of iku-cms, or the path of a packed one`

class Problem extends Error {}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true, allowNegative: true,
    options: {
      name: { type: 'string' }, email: { type: 'string' }, example: { type: 'boolean', default: true }, install: { type: 'boolean', default: true },
      'iku-cms': { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(HELP)
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Problem(`Iku needs Node.js 22 or newer. This is ${process.versions.node}`)

  const prompt = process.stdin.isTTY && createInterface({ input: process.stdin, output: process.stdout })
  const ask = async (question, fallback) => (prompt && (await prompt.question(question)).trim()) || fallback
  const folder = positionals[0] ?? await ask('Folder for the site (my-site): ', 'my-site')
  const target = resolve(folder)
  if (existsSync(target) && readdirSync(target).some((file) => file !== '.git')) throw new Problem(`${folder} is not empty. Choose another folder, or use "npx iku-cms init" to add Iku to a site you already have`)
  const email = values.email ?? (values.install ? await ask('Your email address, to sign in (leave empty to do this later): ') : undefined)
  if (prompt) prompt.close()

  // It ends up in the code, between quotes.
  const words = basename(target).replace(/[-_.]+/g, ' ').trim()
  const name = (values.name ?? words.charAt(0).toUpperCase() + words.slice(1)).replace(/["'`\\$<>{}\r\n]/g, '').trim() || 'My site'

  cpSync(fileURLToPath(new URL('../template', import.meta.url)), target, { recursive: true })
  renameSync(join(target, '_gitignore'), join(target, '.gitignore'))
  for (const file of ['README.md', 'scripts/seed.ts', 'src/iku.config.ts', 'src/schemas/index.ts', 'src/app/layout.tsx', 'src/app/(site)/layout.tsx']) {
    writeFileSync(join(target, file), readFileSync(join(target, file), 'utf8').replaceAll('Iku Journal', () => name))
  }
  const manifest = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
  manifest.name = basename(target).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-site'
  const version = values['iku-cms']
  if (version) manifest.dependencies['iku-cms'] = existsSync(version) ? `file:${resolve(version)}` : version
  writeFileSync(join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`\nMade ${name} in ${target}`)

  // The one that started this: npm, pnpm, yarn or bun.
  const manager = /^(npm|pnpm|yarn|bun)\//.exec(process.env.npm_config_user_agent ?? '')?.[1] ?? 'npm'
  // Only npm needs dashes in front of what a script gets.
  const script = (name) => `${manager} run ${name}${manager === 'npm' && name === 'cms' ? ' --' : ''}`
  let ready = false
  if (values.install) {
    console.log(`\nInstalling with ${manager}…`)
    const run = (command, args, options) => spawnSync(command, args, { cwd: target, stdio: 'inherit', ...options }).status === 0
    // Only fixed words go through a shell, which Windows needs to find these commands.
    if (!run(manager, ['install'], { shell: process.platform === 'win32' })) throw new Problem(`Installing did not work. The files are in ${folder}: run "${manager} install" there to try again`)
    const tool = (script, ...args) => run(process.execPath, [join(target, 'node_modules', script), ...args])
    if (values.example && !tool('tsx/dist/cli.mjs', 'scripts/seed.ts')) throw new Problem('The example content could not be added. Run "' + script('seed') + '" to try again')
    ready = !!email && tool('iku-cms/bin/iku-cms.js', 'user:create', '--email', email)
  }

  const steps = [`cd ${relative(process.cwd(), target) || '.'}`]
  if (!values.install) steps.push(`${manager} install`, ...(values.example ? [script('seed')] : []))
  if (!ready) steps.push(`${script('cms')} user:create --email ${email ?? 'you@example.com'}`)
  console.log(`\nNext:\n${[...steps, script('dev')].map((step) => `  ${step}`).join('\n')}\n\nThe site is on http://localhost:3000, and the studio on /admin`)
}

try { await main() } catch (error) {
  if (!(error instanceof Problem) && !String(error?.code).startsWith('ERR_PARSE_ARGS')) throw error
  console.error(`Error: ${error.message}`)
  process.exitCode = 1
}
