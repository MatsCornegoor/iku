// The whole way, as someone who has neither repository nor terminal: packs both packages, makes a site, builds it and visits it.
// node tests/real.mjs <blank|store> [folder to keep it in]. Installs from npm, so it takes a minute.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [template, kept] = process.argv.slice(2)
const pages = { blank: { '/': 'Say what you do', '/about': 'About us' }, store: { '/': 'Small things that look back', '/shop/mug': 'Morning Mug' } }[template]
assert.ok(pages, 'Give a template: blank or store')
const folder = kept ? resolve(kept) : mkdtempSync(join(tmpdir(), 'iku-real-'))
mkdirSync(folder, { recursive: true })
const site = join(folder, `my-${template}`)
// Settings of whoever runs this must not lead to a real database.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LIBSQL_|S3_|MEDIA_DIR|npm_)/i.test(name)))
const run = (command, args, options) => {
  // The input stays open and silent, as it does for an agent: a question would wait until the time is up.
  const { status, error } = spawnSync(command, args, { cwd: site, env, stdio: ['pipe', 'inherit', 'inherit'], timeout: 400_000, ...options })
  assert.equal(status, 0, `${command} ${args.join(' ')} ${error ?? ''}`)
}

const packages = fileURLToPath(new URL('../..', import.meta.url))
for (const name of ['iku', 'create-iku-cms']) run('pnpm', ['pack', '--pack-destination', folder], { cwd: join(packages, name) })
const tarball = (start) => join(folder, readdirSync(folder).find((file) => file.startsWith(start) && file.endsWith('.tgz')))
run('tar', ['-xzf', tarball('create-iku-cms-')], { cwd: folder })
run(process.execPath, [join(folder, 'package/bin/create-iku-cms.js'), `my-${template}`, '--template', template, '--email', 'admin@example.com', '--iku-cms', tarball('iku-cms-')], { cwd: folder, env: { ...env, USER_PASSWORD: 'correct-horse' } })

const types = () => readFileSync(join(site, 'src/iku-types.ts'), 'utf8')
const before = types()
run('npm', ['run', 'typecheck'])
assert.equal(types(), before, 'iku-types.ts is out of date')
run('npm', ['run', 'build'])

const port = process.env.PORT ?? '3440'
env.SITE_URL = `http://localhost:${port}`
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', port], { cwd: site, env, stdio: 'inherit' })
try {
  const visit = (path) => fetch(`http://localhost:${port}${path}`)
  for (let i = 0; ; i++) {
    if (await visit('/api/cms/health').then((r) => r.ok, () => false)) break
    assert.ok(i < 60, 'The site does not start')
    await new Promise((done) => setTimeout(done, 500))
  }
  for (const [path, text] of Object.entries(pages)) {
    const response = await visit(path)
    const html = await response.text()
    assert.equal(response.status, 200, path)
    assert.ok(html.includes(text), `${path} has no "${text}"`)
    const image = html.match(/\/_next\/image\?url=[^" ]+/)?.[0].replaceAll('&amp;', '&')
    assert.ok(image, `${path} has no resized image`)
    assert.equal((await visit(image)).status, 200, image)
    // next/og finds other libraries here than in this repository.
    const shared = html.match(/property="og:image" content="([^"]+)/)?.[1].replaceAll('&amp;', '&')
    if (shared) assert.match((await fetch(shared)).headers.get('content-type'), /^image\/(png|jpeg)/, shared)
    assert.ok((await (await visit('/sitemap.xml')).text()).includes(`<loc>${env.SITE_URL}${path}</loc>`), `${path} is not in the sitemap`)
  }
  assert.equal((await visit('/nothing-here')).status, 404)
  assert.equal((await visit('/admin')).status, 200)
  console.log(`\nThe template "${template}" works`)
} finally {
  server.kill()
  if (!kept) rmSync(folder, { recursive: true, force: true })
}
