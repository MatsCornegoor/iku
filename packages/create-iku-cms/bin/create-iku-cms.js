#!/usr/bin/env node
// Starts a website with Iku: npm create iku-cms my-site
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const HELP = `Usage: npm create iku-cms@latest [folder] -- [options]

  --template <name>        blank: a small website to build on
                           store: an example shop, with products, a cart, a journal and two languages
  --name "My site"         The name of the site
  --email you@example.com  Makes your account
  --no-example             Starts with an empty database. "npm run seed" adds the example content later
  --no-install             Only writes the files
  --iku-cms <version>      Another version of iku-cms, or the path of a packed one`

const TEMPLATES = ['blank', 'store']

class Problem extends Error {}

let prompt

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true, allowNegative: true,
    options: {
      template: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, example: { type: 'boolean', default: true }, install: { type: 'boolean', default: true },
      'iku-cms': { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return console.log(HELP)
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Problem(`Iku needs Node.js 22 or newer. This is ${process.versions.node}`)

  const checkTemplate = (name) => { if (!TEMPLATES.includes(name)) throw new Problem(`There is no template "${name}". Choose ${TEMPLATES.join(' or ')}`) }
  if (values.template !== undefined) checkTemplate(values.template)

  // Only asks when someone can see the question and answer it, so agents and CI never wait.
  if (process.stdin.isTTY && process.stdout.isTTY && !process.env.CI) prompt = createInterface({ input: process.stdin, output: process.stdout })
  const ask = async (question, fallback) => (prompt && (await prompt.question(question)).trim()) || fallback
  const folder = positionals[0] ?? await ask('Folder for the site (my-site): ', 'my-site')
  const target = resolve(folder)
  if (existsSync(target) && readdirSync(target).some((file) => file !== '.git')) throw new Problem(`${folder} is not empty. Choose another folder, or use "npx iku-cms init" to add Iku to a site you already have`)
  const template = values.template ?? await ask('Template, blank or store (blank): ', 'blank')
  checkTemplate(template)
  const email = values.email ?? (values.install ? await ask('Your email address, to sign in (leave empty to do this later): ') : undefined)
  prompt?.close()

  // It ends up in the code, between quotes.
  const words = basename(target).replace(/[-_.]+/g, ' ').trim()
  const name = (values.name ?? words.charAt(0).toUpperCase() + words.slice(1)).replace(/["'`\\$<>{}\p{Cc}]/gu, '').trim() || 'My site'

  cpSync(fileURLToPath(new URL(`../template/${template}`, import.meta.url)), target, { recursive: true })
  renameSync(join(target, '_gitignore'), join(target, '.gitignore'))
  for (const file of readdirSync(target, { recursive: true }).filter((file) => /\.(tsx?|json|md)$/.test(file))) {
    const text = readFileSync(join(target, file), 'utf8')
    const named = text.replace(/Iku Store|My site/g, () => name)
    if (named !== text) writeFileSync(join(target, file), named)
  }
  const manifest = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'))
  manifest.name = basename(target).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-site'
  const version = values['iku-cms']
  if (version) manifest.dependencies['iku-cms'] = existsSync(version) ? `file:${resolve(version)}` : version
  writeFileSync(join(target, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`\nMade ${name} in ${target}, from the template "${template}"`)
  if (!values.template && !prompt) console.log(`For ${template === 'blank' ? 'an example shop' : 'a small website'} instead, use --template ${TEMPLATES.find((name) => name !== template)}`)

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
    if (values.example && !run(manager, ['run', 'seed'], { shell: process.platform === 'win32' })) throw new Problem('The example content could not be added. Run "' + script('seed') + '" to try again')
    ready = !!email && tool('iku-cms/bin/iku-cms.js', 'user:create', '--email', email)
  }

  const steps = [`cd ${relative(process.cwd(), target) || '.'}`]
  if (!values.install) steps.push(`${manager} install`, ...(values.example ? [script('seed')] : []))
  if (!ready) steps.push(`${script('cms')} user:create --email ${email ?? 'you@example.com'}`)
  console.log(`\nNext:\n${[...steps, script('dev')].map((step) => `  ${step}`).join('\n')}\n\nThe site is on http://localhost:3000, and the studio on /admin`)
  if (!values.example) console.log(`It is still empty. "${script('seed')}" adds the example content`)
}

try { await main() } catch (error) {
  // An open question would keep this running.
  prompt?.close()
  if (!(error instanceof Problem) && !String(error?.code).startsWith('ERR_PARSE_ARGS')) throw error
  console.error(`Error: ${error.message}`)
  process.exitCode = 1
}
