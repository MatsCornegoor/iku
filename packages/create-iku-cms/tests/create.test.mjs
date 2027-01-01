import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const folder = mkdtempSync(join(tmpdir(), 'create-iku-cms-'))
after(() => rmSync(folder, { recursive: true, force: true }))
const createWith = (manager, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/create-iku-cms.js', import.meta.url)), ...args], { cwd: folder, encoding: 'utf8', env: { ...process.env, npm_config_user_agent: `${manager}/1.0.0` } })
const create = (...args) => createWith('npm', ...args)

const read = (...path) => readFileSync(join(folder, ...path), 'utf8')

for (const [template, other, files] of [['blank', 'store', ['content/home.json', 'content/images/hills.webp', 'src/schemas.ts']], ['store', 'blank', ['scripts/seed.ts', 'scripts/images/hero.webp', 'src/site/cart.tsx']]]) {
  test(`writes a site with its own name: ${template}`, () => {
    const { status, stdout } = create(`Bakery-${template}`, '--no-install', '--template', template)
    assert.equal(status, 0)
    assert.match(stdout, /npm run seed\n +npm run cms -- user:create/)
    assert.ok(!stdout.includes(`--template ${other}`))
    const site = (file) => read(`Bakery-${template}`, file)
    const { name, scripts } = JSON.parse(site('package.json'))
    assert.equal(name, `bakery-${template}`)
    assert.match(scripts.typecheck, /^iku-cms types && /)
    assert.match(site('src/iku.config.ts'), new RegExp(`title: 'Bakery ${template}'`))
    assert.match(site('README.md'), new RegExp(`^# Bakery ${template}\n`))
    assert.match(site('src/iku-types.ts'), /export type Page = /)
    assert.match(site('next.config.ts'), /withIku/)
    assert.match(site('.env.example'), /LIBSQL_URL/)
    assert.match(site('.gitignore'), /^data\/$/m)
    for (const file of files) assert.ok(existsSync(join(folder, `Bakery-${template}`, file)), file)
    for (const file of ['tests', 'playwright.config.ts', '_gitignore', 'data', '.env', '.next', 'node_modules']) assert.ok(!existsSync(join(folder, `Bakery-${template}`, file)), file)
    assert.ok(!spawnSync('grep', ['-rlE', 'Iku Store|My site', '--exclude=.env.example', join(folder, `Bakery-${template}`)], { encoding: 'utf8' }).stdout)
  })
}

test('has instructions for AI agents, which `next dev` leaves as they are', () => {
  const { hasCurrentAgentRules, hasCurrentAgentUpgrade } = createRequire(new URL('../../../apps/blank/package.json', import.meta.url))('next/dist/server/lib/generate-agent-files.js')
  for (const site of ['Bakery-blank', 'Bakery-store']) {
    assert.match(read(site, 'AGENTS.md'), /^# Working on this website\n/)
    assert.equal(read(site, 'CLAUDE.md'), '@AGENTS.md\n')
    assert.ok(hasCurrentAgentRules(join(folder, site)) && hasCurrentAgentUpgrade(join(folder, site)))
  }
  assert.doesNotMatch(read('Bakery-blank', 'AGENTS.md'), /scripts\/seed|shop/)
})

test('takes blank without a terminal, and says how to get the other', () => {
  const { status, stdout } = create('no-choice', '--no-install', '--no-example')
  assert.equal(status, 0)
  assert.match(stdout, /template "blank"\n.*--template store/)
  assert.match(stdout, /still empty\. "npm run seed"/)
  assert.ok(existsSync(join(folder, 'no-choice', 'content')))
})

test('refuses a template that does not exist', () => {
  const { status, stderr } = create('unknown', '--no-install', '--template', 'blog')
  assert.equal(status, 1)
  assert.equal(stderr, 'Error: There is no template "blog". Choose blank or store\n')
  assert.ok(!existsSync(join(folder, 'unknown')))
})

test('explains the next steps for the package manager that started it', () => {
  const { stdout } = createWith('pnpm', 'with-pnpm', '--no-install')
  assert.match(stdout, /pnpm install\n +pnpm run seed\n +pnpm run cms user:create --email/)
  assert.match(readFileSync(join(folder, 'with-pnpm', 'pnpm-workspace.yaml'), 'utf8'), /esbuild: false/)
})

test('keeps code out of the name', () => {
  assert.equal(create('quotes', '--no-install', '--name', "Joe's `${1}` \\ shop").status, 0)
  assert.match(readFileSync(join(folder, 'quotes', 'src/iku.config.ts'), 'utf8'), /title: 'Joes 1 {2}shop'/)
})

test('leaves a folder with something in it alone', () => {
  writeFileSync(join(folder, 'quotes', 'mine.txt'), 'x')
  const { status, stderr } = create('quotes', '--no-install')
  assert.equal(status, 1)
  assert.match(stderr, /not empty/)
  assert.equal(create('other', '--unknown').status, 1)
})
