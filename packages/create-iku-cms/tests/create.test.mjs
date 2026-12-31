import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const folder = mkdtempSync(join(tmpdir(), 'create-iku-cms-'))
after(() => rmSync(folder, { recursive: true, force: true }))
const createWith = (manager, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/create-iku-cms.js', import.meta.url)), ...args], { cwd: folder, encoding: 'utf8', env: { ...process.env, npm_config_user_agent: `${manager}/1.0.0` } })
const create = (...args) => createWith('npm', ...args)

test('writes a site with its own name', () => {
  const { status, stdout } = create('Bakery-west', '--no-install')
  assert.equal(status, 0)
  assert.match(stdout, /npm run cms -- user:create/)
  const read = (file) => readFileSync(join(folder, 'Bakery-west', file), 'utf8')
  assert.equal(JSON.parse(read('package.json')).name, 'bakery-west')
  assert.match(read('src/iku.config.ts'), /title: 'Bakery west'/)
  assert.match(read('next.config.ts'), /withIku/)
  assert.match(read('.gitignore'), /^data\/$/m)
  for (const file of ['tests', 'playwright.config.ts', '_gitignore', 'data', '.env']) assert.ok(!existsSync(join(folder, 'Bakery-west', file)), file)
  assert.ok(!spawnSync('grep', ['-rl', 'Iku Journal', join(folder, 'Bakery-west')], { encoding: 'utf8' }).stdout)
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
