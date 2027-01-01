import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { check } from '@/cli/check'
import { checkPages, findErrors, findTargets } from '@/cli/check/pages'
import { checkFiles } from '@/cli/check/project'
import { checkRoutes } from '@/cli/check/routes'
import { init } from '@/cli/init'
import { createContentStore, type DocumentRecord, type Json } from '@/core/content-store'
import { type CmsConfig, defineConfig, type NamedDefinition } from '@/index'
import { tempDir, testDb } from './helpers'

const types: NamedDefinition[] = [
  { name: 'page', type: 'document', fields: [
    { name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }, { name: 'body', type: 'array', of: [{ type: 'block' }] },
    { name: 'kind', type: 'string' }, { name: 'link', type: 'url', options: { allowRelative: true }, hidden: ({ document }) => document.kind === 'plain' },
  ] },
  { name: 'post', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }, { name: 'publishedAt', type: 'datetime' }] },
  { name: 'author', type: 'document', fields: [{ name: 'name', type: 'string' }] },
]
const make = (options: Partial<CmsConfig> = {}) => defineConfig({ title: 'Test', types, routes: { page: '', post: 'blog' }, ...options })
const write = (directory: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), text) }
}
const record = (id: string, type: string, slug: string | undefined, fields: Json = {}, published = true): DocumentRecord => {
  const draft = { _type: type, ...(slug !== undefined && { slug: { _type: 'slug', current: slug } }), ...fields }
  return { id, type, draft, published: published ? draft : null, rev: '1', status: published ? 'published' : 'draft', hasChanges: false, createdAt: 0, updatedAt: 0, publishedAt: 0 }
}
const routesOf = async (documents: DocumentRecord[], options?: Partial<CmsConfig>, siteUrl?: string) => checkRoutes(make(options), documents, siteUrl)
const messages = (problems: { where?: string; message: string }[]) => problems.map((p) => `${p.where ?? ''} | ${p.message}`)

describe('project files', () => {
  const project = async (files: Record<string, string> = {}) => {
    const directory = tempDir()
    mkdirSync(join(directory, 'app'))
    await init(directory)
    write(directory, files)
    return directory
  }

  it('accepts what init writes, and other ways to write it', async () => {
    expect(checkFiles(await project())).toEqual([])
    const other = tempDir()
    write(other, {
      'src/app/(cms)/admin/[[...tool]]/page.jsx': '', 'src/app/(cms)/api/cms/[...all]/route.js': `export * from '../../../../handlers'`,
      'next.config.mjs': `import { withIku } from 'iku-cms/config'\nconst plugins = [withIku]\nexport default plugins.reduce((config, plugin) => plugin(config), {})`,
    })
    expect(checkFiles(other)).toEqual([])
  })

  it('says what is missing', async () => {
    const directory = await project({ 'next.config.ts': `import { withIku } from 'iku-cms/config'\n// withIku\nexport default {}`, 'app/api/cms/[...path]/route.ts': 'export const { GET, POST } = handlers // PUT' })
    rmSync(join(directory, 'app/admin'), { recursive: true })
    expect(checkFiles(directory).map((p) => [p.level, p.message.slice(0, 50)])).toEqual([
      ['error', 'The page of the studio, app/admin/[[...path]]/page'], ['warning', 'The API route does not export PUT, PATCH, DELETE'], ['warning', 'withIku is not used here. Without it, other sites '],
    ])
    write(directory, { 'app/admin/page.tsx': '' })
    expect(checkFiles(directory)[0]).toMatchObject({ where: 'app/admin/page.tsx', message: 'The studio needs all addresses under /admin' })
    expect(checkFiles(tempDir())).toMatchObject([{ message: 'There is no app folder' }])
  })
})

describe('search engines', () => {
  it('misses the sitemap only when seo() is on', async () => {
    const directory = tempDir()
    mkdirSync(join(directory, 'app'))
    await init(directory)
    expect(checkFiles(directory)).toEqual([])
    expect(checkFiles(directory, ['seo'])).toMatchObject([{ level: 'warning', message: 'The plugin seo() is on, but there is no sitemap' }])
    write(directory, { 'app/sitemap.ts': '' })
    expect(checkFiles(directory, ['seo'])).toEqual([])
  })

  it('warns about SITE_URL when it is wrong, or missing at a remote database', async () => {
    const directory = tempDir()
    const index = JSON.stringify(join(import.meta.dirname, '../src/index.ts')), plugin = JSON.stringify(join(import.meta.dirname, '../src/plugins/seo/index.ts'))
    write(directory, { 'package.json': '{}', 'app/sitemap.ts': '', 'iku.config.ts': `import { defineConfig } from ${index}\nimport { seo } from ${plugin}\nexport default defineConfig({ title: 'x', routes: { page: '' }, plugins: [seo()], types: [{ name: 'page', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }] }] })` })
    const about = async (siteUrl: string, database: string) => {
      vi.stubEnv('SITE_URL', siteUrl)
      vi.stubEnv('LIBSQL_URL', database)
      let text = ''
      const spy = vi.spyOn(console, 'log').mockImplementation((line) => { text += line })
      await check({ config: join(directory, 'iku.config.ts'), skipPages: true, json: true })
      spy.mockRestore()
      const { warnings, tips, target } = JSON.parse(text)
      expect(target).toBeDefined()
      return [...warnings.map((w: any) => w.message), ...tips].filter((m: string) => m.includes('SITE_URL'))
    }
    try {
      const local = `file:${join(directory, 'none.db')}`
      expect(await about('https://example.com', local)).toEqual([])
      expect(await about('', local)).toEqual([expect.stringMatching(/^Set SITE_URL where the site will run/)])
      expect(await about('example.com', local)).toEqual(['SITE_URL is "example.com", which is not a full address, so there is no sitemap'])
      // Nothing listens there.
      expect(await about('', 'http://127.0.0.1:1')).toEqual(['SITE_URL is not set, so there is no sitemap'])
    } finally { vi.unstubAllEnvs() }
  }, 30_000)
})

describe('routes', () => {
  it('gives every published document its address', async () => {
    const { problems, pages } = await routesOf([record('home', 'page', 'home'), record('a', 'post', 'a'), record('draft', 'post', 'a', {}, false), record('ann', 'author', undefined), record('secret.x', 'page', 'x')])
    expect(problems).toEqual([])
    expect(pages.map((p) => p.path)).toEqual(['/', '/blog/a'])
  })

  it('finds mistakes in routes and slugs', async () => {
    const { problems } = await routesOf([record('a', 'page', 'same'), record('b', 'page', 'same'), record('c', 'page', undefined), record('d', 'page', '/about')], { routes: { page: '', post: '/blog/', author: 'team', event: 'events' } })
    expect(messages(problems)).toEqual([
      'routes in the config | The prefix "/blog/" of "post" starts or ends with a slash, which gives wrong addresses',
      'routes in the config | Documents of type "author" have no address, because the type has no field "slug"',
      'routes in the config | There is no document type "event"',
      'b (page)  slug | The address /same is also that of a (page), so only one of them can be seen',
      'c (page)  slug | This document is published, but has no address, because its slug is empty',
      'd (page)  slug | The slug "/about" has a slash too many, which gives a wrong address',
    ])
  })

  it('allows the same slug in another language', async () => {
    const translations = { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page'] }
    const documents = ['en', 'nl', 'nl'].map((language, i) => record(`p${i}`, 'page', 'x', { language }))
    expect((await routesOf(documents.slice(0, 2), { translations })).problems).toEqual([])
    expect(messages((await routesOf(documents, { translations })).problems)).toEqual(['p2 (page)  slug | The address /nl/x is also that of p1 (page), so only one of them can be seen'])
  })

  it('follows links in the content, but not those in hidden fields', async () => {
    const link = (href: string) => ({ body: [{ _type: 'block', _key: 'a', style: 'normal', children: [], markDefs: [{ _type: 'link', _key: 'm', href }] }] })
    const { problems, links } = await routesOf([
      record('a', 'page', 'a', link('/b/?x=1#top')), record('b', 'page', 'b', link('/secret')), record('c', 'page', 'c', link('https://my.site/contact')), record('d', 'page', 'd', link('https://else.where/x')),
      record('e', 'page', 'e', { kind: 'plain', link: '/gone' }), record('f', 'page', 'f', { link: '/gone' }), record('s', 'page', 'secret', {}, false),
    ], {}, 'https://my.site')
    expect(messages(problems)).toEqual(['b (page)  body[0].markDefs[0].href | This links to /secret, the address of "s", which is not published'])
    expect(links).toEqual([{ where: 'c (page)  body[0].markDefs[0].href', path: '/contact' }, { where: 'f (page)  link', path: '/gone' }])
  })
})

describe('reading a page', () => {
  it('finds links and images of the same site', () => {
    const { links, images } = findTargets(`<!-- <a href="/comment"> --><script>'<a href="/script">'</script>
      <a class="x" href="/a?b=1&amp;c=2#d">a</a><a data-href="/no" href='b'>b</a><a href="#top"></a><a href="mailto:a@b.c"></a><a href="https://else.where/"></a><a href=/plain></a>
      <img alt="a > b" src="/_next/image?url=%2Fx.png&amp;w=64"><img src="data:image/png;base64,AA"><source srcset="/one.webp 1x, /two.webp 2x"><video poster="/p.jpg"></video>`, '/blog/x', 'http://s')
    expect([...links]).toEqual(['/a?b=1&c=2', '/blog/b', '/plain'])
    expect([...images]).toEqual(['/_next/image?url=%2Fx.png&w=64', '/one.webp', '/p.jpg'])
  })

  it('finds errors that came after the status', () => {
    expect(findErrors(String.raw`self.__next_f.push([1,"5a:E{\"digest\":\"86973\",\"name\":\"Error\",\"message\":\"no \\\"x\\\" today\",\"stack\":[]}\n"])`)).toEqual([{ digest: '86973', message: 'no "x" today' }])
    expect(findErrors(String.raw`push([1,"7:E{\"digest\":\"12\"}\n8:E{\"digest\":\"NEXT_REDIRECT;x\"}"])`).map((e) => e.digest)).toEqual(['12', 'NEXT_REDIRECT;x'])
  })
})

describe('pages', () => {
  const asked: string[] = []
  const servers: ReturnType<typeof createServer>[] = []
  afterEach(() => { asked.length = 0 })
  afterAll(() => { for (const s of servers) s.close() })
  type Answer = string | number | { to: string } | ((request: IncomingMessage, response: ServerResponse) => void)
  /** A site with these addresses. A text is a page, and everything else is not found. */
  const site = async (answers: Record<string, Answer>) => {
    const server = createServer((request, response) => {
      asked.push(`${request.method} ${request.url}`)
      const answer = { '/api/cms/health': '{"ok":true}', '/admin': 'login', ...answers }[request.url!] ?? 404
      if (typeof answer === 'function') return answer(request, response)
      if (typeof answer === 'object') return response.writeHead(307, { location: answer.to }).end()
      response.writeHead(typeof answer === 'number' ? answer : 200, { 'content-type': /\.png$/.test(request.url!) ? 'image/png' : 'text/html' }).end(typeof answer === 'string' ? answer : '')
    })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  const run = async (answers: Record<string, Answer>, documents: DocumentRecord[], options: Partial<Parameters<typeof checkPages>[0]> = {}) => {
    const config = make()
    return checkPages({ url: await site(answers), own: true, config, routes: await checkRoutes(config, documents), ...options })
  }
  const home = record('home', 'page', 'home')
  const posts = ['a', 'b', 'c'].map((slug) => record(slug, 'post', slug))

  it('is silent when all is well, and only asks with GET and HEAD', async () => {
    const result = await run({ '/': '<a href="/blog/a">a</a><a href="/contact/">c</a><a href="/admin">s</a><img src="/x.png">', '/blog/a': { to: '/blog/a/' }, '/blog/a/': '<a href="/">home</a>', '/contact/': 'x', '/x.png': 'x' }, [home, posts[0]])
    expect(result).toEqual({ problems: [], pages: 2, links: 1, images: 1, skipped: [] })
    expect(asked.sort()).toEqual(['GET /', 'GET /admin', 'GET /api/cms/health', 'GET /blog/a', 'GET /blog/a/', 'HEAD /contact/', 'HEAD /x.png'])
  })

  it('reports the same problem once', async () => {
    const { problems } = await run({ '/': '<a href="/gone">x</a><img src="/x.png"><img src="/page.jpg">', '/page.jpg': 'not an image' }, [home, ...posts])
    expect(messages(problems)).toEqual([
      '/blog/a  a (post) | The page is not found (404), but routes in the config say that documents of type "post" live there. The same for /blog/b, /blog/c',
      '/ | The image /x.png does not load (404)', '/ | The image /page.jpg does not load (200, but it is a page)', '/ | The link to /gone leads nowhere (404)',
    ])
  })

  it('misses a title on a whole page', async () => {
    const { problems } = await run({ '/': '<html><head><title>x</title></head></html>', '/blog/a': '<html><body><svg><title>Logo</title></svg></body></html>' }, [home, posts[0]])
    expect(messages(problems)).toEqual(['/blog/a  a (post) | The page has no title, for browser tabs and search results'])
  })

  it('finds server errors, and redirects that lead nowhere', async () => {
    const { problems } = await run({ '/': 500, '/blog/a': { to: '/old' }, '/blog/b': { to: '/blog/b' }, '/blog/c': { to: 'https://else.where/' } }, [home, ...posts], { errorFor: () => 'TypeError: x (src/page.tsx:3)' })
    expect(messages(problems)).toEqual([
      '/  home (page) | The page gives an error (500): TypeError: x (src/page.tsx:3)',
      '/blog/a  a (post) | The page redirects to /old, which is not found (404), but routes in the config say that documents of type "post" live there',
      '/blog/b  b (post) | The page keeps redirecting: /blog/b → /blog/b → /blog/b → /blog/b → …',
    ])
  })

  it('only warns about posts for later', async () => {
    const { problems } = await run({ '/': 'x' }, [home, record('l', 'post', 'l', { publishedAt: '2999-01-01T00:00:00.000Z' })])
    expect(problems).toMatchObject([{ level: 'warning', where: '/blog/l  l (post)' }])
  })

  it('keeps to its limits, and stops when the site asks for that', async () => {
    expect(await run({ '/': 'x', '/blog/a': 'x', '/blog/b': 'x' }, [home, ...posts], { max: 2 })).toMatchObject({ problems: [], pages: 2, skipped: ['2 of 4 pages: more than --max 2'] })
    const busy = await run({ '/': 429 }, [home])
    expect(busy).toMatchObject({ problems: [], pages: 0, skipped: ['1 page: the site asked to slow down'] })
    const slow = await run({ '/': () => {} }, [home], { seconds: 0.3 })
    expect(slow).toMatchObject({ problems: [], pages: 0, skipped: ['1 page: it took more than 0.3 seconds'] })
  })

  it('does not blame the pages when it is another site', async () => {
    expect(messages((await run({ '/api/cms/health': 404 }, [home])).problems)[0]).toMatch(/There is no Iku API at .* so this is probably another site/)
    expect(messages((await run({ '/api/cms/health': { to: 'https://www.my.site/' } }, [home])).problems)[0]).toMatch(/redirects to https:\/\/www.my.site, and only the given site is checked/)
    expect(messages((await run({ '/api/cms/content/page?limit=1': '{"items":[{"_id":"other"}]}' }, [home], { own: false })).problems)[0]).toMatch(/another database than this command: "other" is not in/)
    expect(asked.filter((a) => a === 'GET /')).toEqual([])
    const gone = await checkPages({ url: 'http://127.0.0.1:1', config: make(), routes: await routesOf([home]) })
    expect(messages(gone.problems)[0]).toMatch(/The site does not answer/)
  })
})

describe('the command', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

  it('reports everything at once as JSON, and changes nothing', async () => {
    const directory = tempDir()
    mkdirSync(join(directory, 'app'))
    await init(directory)
    write(directory, {
      'package.json': '{}', 'iku-types.ts': 'old',
      'iku.config.ts': `import { defineConfig } from ${JSON.stringify(join(import.meta.dirname, '../src/index.ts'))}\nexport default defineConfig({ title: 'x', routes: { page: '' }, types: [{ name: 'page', type: 'document', fields: [{ name: 'title', type: 'string', validation: (r) => r.required() }, { name: 'slug', type: 'slug' }, { name: 'next', type: 'reference', to: { type: 'page' } }, { name: 'photo', type: 'image' }] }] })`,
      'app/page.tsx': `\nfetchContent('*[_type == "page"]{ titel }')`,
    })
    const db = await testDb()
    const config = make({ types: [{ name: 'page', type: 'document', fields: [{ name: 'next', type: 'reference', to: { type: 'page' } }, { name: 'photo', type: 'image' }] }] })
    await createContentStore({ db, schema: config.schema, indexedFields: [], translations: null, history: 0 }).importMany([
      { id: 'a', draft: { _type: 'page', title: 'A', slug: { _type: 'slug', current: 'home' }, next: { _type: 'reference', _ref: 'b' }, photo: { _type: 'image', asset: { _type: 'reference', _ref: 'f' } } } },
      { id: 'b', draft: { _type: 'page', slug: { _type: 'slug', current: 'b' } } },
    ].map(({ id, draft }) => ({ id, draft, published: id === 'a' ? draft : null, createdAt: 1, updatedAt: 1 })))
    const key = '2026/01/00000000-0000-0000-0000-000000000000/f.png'
    await db.execute(`INSERT INTO media_assets (id, storage_key, public_url, mime_type, size_bytes, created_at) VALUES ('f', ?, ?, 'image/png', 1, 1)`, [key, `/api/cms/media/file/${key}`])
    const { rows: [{ file }] } = await db.execute('PRAGMA database_list')
    vi.stubEnv('LIBSQL_URL', process.env.TEST_LIBSQL_URL ?? `file:${file}`)
    vi.stubEnv('MEDIA_DIR', join(directory, 'media'))
    const tables = async () => (await db.execute('SELECT sql FROM sqlite_master ORDER BY name')).rows.map((r) => r.sql)
    const before = await tables()

    let text = ''
    vi.spyOn(console, 'log').mockImplementation((line) => { text += line })
    expect(await check({ config: join(directory, 'iku.config.ts'), skipPages: true, json: true })).toBe(1)
    const result = JSON.parse(text)
    expect(result.ok).toBe(false)
    expect(result.errors.map((e: any) => [e.check, e.where?.split('/').at(-1), e.message, !!e.fix])).toEqual([
      ['setup', 'a (page)  next', 'The referenced document is not published yet: "b"', true],
      ['setup', 'a (page)', `The file ${key} is not in the media folder, so this image or file does not load`, true],
      ['types', 'page.tsx:2', 'The field "titel" does not exist in "page". Did you mean "title"?', true],
      ['types', 'iku-types.ts', 'This file is out of date', true],
    ])
    expect(result.warnings).toEqual([])
    expect(result.skipped).toEqual(['The pages (--skip-pages)'])
    expect(result.target.database.remote).toBe(!!process.env.TEST_LIBSQL_URL)
    expect(await tables()).toEqual(before)
    expect(readFileSync(join(directory, 'iku-types.ts'), 'utf8')).toBe('old')
  })

  it('explains a config that does not load', async () => {
    const directory = tempDir()
    write(directory, { 'package.json': '{}', 'iku.config.ts': `throw new Error('oops')` })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await check({ config: join(directory, 'iku.config.ts') })).toBe(1)
    expect(log.mock.calls.flat().join('\n')).toMatch(/The config does not load: oops\n    → Correct this first/)
  })
})
