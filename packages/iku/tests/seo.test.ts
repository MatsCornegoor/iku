import { NextRequest } from 'next/server'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { defineConfig } from '@/core/config'
import { log } from '@/core/log'
import { createHandlers } from '@/next/handlers'
import { createSite } from '@/next/site'
import { seo, type SeoOptions } from '@/plugins/seo'
import { PART } from '@/plugins/seo/address'
import { fallbacksOf, hintsOf, seoOf } from '@/plugins/seo/rules'
import { createSeo } from '@/plugins/seo/site'
import { contentModel } from '@/server/content-model'
import { type Cms, createCms } from '@/server/cms'
import { generateTypes } from '@/typegen'
import { testDb } from './helpers'

let preview = false
vi.mock('next/cache', () => ({ revalidateTag: () => {}, unstable_cache: (read: unknown) => read }))
vi.mock('next/headers', () => ({ draftMode: async () => ({ isEnabled: preview }), cookies: async () => ({ get: () => ({ value: 'x' }) }) }))
vi.mock('next/server', async (original) => ({ ...await original<object>(), connection: async () => {} }))

const text = (name: string, more = {}) => ({ name, type: 'string' as const, ...more })
const image = (name: string, more = {}) => ({ name, type: 'image' as const, ...more })
const doc = (name: string, fields: any[] = [], more = {}) => ({ name, type: 'document' as const, fields: [text('title'), { name: 'slug', type: 'slug' as const }, ...fields], ...more })
const configWith = (options?: SeoOptions) => defineConfig({
  title: 'Config name', routes: { page: '', post: 'blog', customer: 'customers' },
  types: [doc('page', [image('secret', { private: true }), text('description', { private: true }), text('intro'), image('cover')]), doc('post', [{ name: 'photos', type: 'array', of: [{ type: 'image' }] }]), doc('customer', [], { publicApi: false }), doc('note'), { name: 'settings', type: 'document', fields: [text('title'), text('description')] }],
  plugins: [seo(options)], translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page'] },
})
const config = configWith({ types: ['page', 'post'], settings: 'settings' })
let cms: Cms
const getCms = async () => cms
const site = createSeo({ ...createSite(getCms, config), config, getCms })
const slug = (current: string) => ({ _type: 'slug', current })
const save = async (id: string, document: object) => cms.content.save(id, document as any, (await cms.content.find(id))?.rev ?? null)
const publish = async (id: string, document: object) => { const { rev } = await save(id, document); return cms.content.publish(id, rev) }
const put = (id: string, document: any) => cms.content.importMany([{ id, draft: document, published: document, createdAt: 1, updatedAt: 1 }], { replace: true })
const page = (id: string, more: object = {}) => publish(id, { _type: 'page', title: id, slug: slug(id), ...more })
const addresses = async () => (await site.sitemap()).map((e) => e.url.replace('https://example.com', ''))
const request = async (path: string) => createHandlers(getCms).GET(new NextRequest(`http://evil.example/api/cms/${path}`), { params: Promise.resolve({ path: path.split('/') }) })

beforeEach(async () => { preview = false; vi.stubEnv('SITE_URL', 'https://example.com/'); cms = await createCms(config, { db: await testDb() }) })
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('the sitemap', () => {
  it('has every published page, and nothing else', async () => {
    await page('home')
    await page('about')
    // Imports can have what the studio refuses.
    await put('p1', { _type: 'post', title: 'x', slug: slug('één & twee/drie') })
    await save('draft', { _type: 'page', title: 'x', slug: slug('draft') })
    await page('private.page')
    await publish('c', { _type: 'customer', title: 'x', slug: slug('ann') })
    await publish('n', { _type: 'note', title: 'x', slug: slug('note') })
    await publish('empty', { _type: 'page', title: 'x' })
    await page('out', { seo: { _type: 'seo', noIndex: true } })
    await page('in', { seo: { _type: 'seo', noIndex: false } })
    expect(await addresses()).toEqual(['/about', '/', '/in', '/blog/%C3%A9%C3%A9n%20%26%20twee/drie'])
  })
  it('follows what is published, not the draft, also in preview', async () => {
    const { publishedAt } = await page('about')
    await save('about', { _type: 'page', title: 'x', slug: slug('moved'), seo: { noIndex: true } })
    preview = true
    expect(await site.sitemap()).toEqual([{ url: 'https://example.com/about', lastModified: new Date(publishedAt!).toISOString() }])
    await cms.content.publish('about', (await cms.content.get('about')).rev)
    expect(await addresses()).toEqual([])
  })
  it('has the languages that search engines may see', async () => {
    await page('about', { language: 'en' })
    const nl = (more = {}) => publish('over', { _type: 'page', title: 'Over', slug: slug('over'), language: 'nl', translationGroup: 'about', ...more })
    await nl()
    const languages = { en: 'https://example.com/about', nl: 'https://example.com/nl/over' }
    expect((await site.sitemap()).map((e) => e.alternates)).toEqual([{ languages }, { languages }])
    expect((await site.metadataFor({ _id: 'over' })).alternates).toEqual({ canonical: languages.nl, languages })
    await nl({ seo: { noIndex: true } })
    expect((await site.sitemap()).map((e) => e.alternates)).toEqual([undefined])
    expect((await site.metadataFor({ _id: 'about' })).alternates).toEqual({ canonical: languages.en })
  })
  it('only uses SITE_URL, and is not there without it', async () => {
    await page('about', { cover: undefined })
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    for (const url of ['', 'example.com', 'ftp://example.com']) {
      vi.stubEnv('SITE_URL', url)
      await expect(site.sitemap()).rejects.toThrow(/404/)
      expect(await site.robots()).toEqual({ rules: { userAgent: '*', allow: '/' } })
      expect((await request('plugins/seo/sitemap/2.xml')).status).toBe(404)
      const { title, alternates, openGraph } = await site.metadataFor({ _id: 'about' })
      expect([title, alternates, openGraph?.url]).toEqual([{ absolute: 'about | Config name' }, undefined, undefined])
    }
    expect(warn).toHaveBeenCalledWith('seo.no_site_url', expect.anything())
  })
  it('goes on in other files when there are many pages', async () => {
    await cms.db.execute(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?) INSERT INTO documents (id, draft_json, published_json, rev, created_at, updated_at, published_at)
      SELECT printf('p%06d', i), d, d, 'r', 1, 1, 1 FROM (SELECT i, json_object('_type', 'page', 'language', CASE i % 2 WHEN 1 THEN 'en' ELSE 'nl' END, 'translationGroup', CASE i WHEN ${PART + 1} THEN 'p000002' END, 'slug', json_object('current', 's' || i)) AS d FROM n)`, [PART + 1])
    const first = await site.sitemap()
    expect(first.length).toBe(PART)
    // Its other language is in the second file.
    expect(first[1].alternates?.languages).toEqual({ en: `https://example.com/s${PART + 1}`, nl: 'https://example.com/nl/s2' })
    expect((await site.robots()).sitemap).toEqual(['https://example.com/sitemap.xml', 'https://example.com/api/cms/plugins/seo/sitemap/2.xml'])
    const second = await request('plugins/seo/sitemap/2.xml')
    expect(second.headers.get('content-type')).toBe('application/xml')
    const body = await second.text()
    expect(body.match(/<loc>.*?<\/loc>/g)).toEqual([`<loc>https://example.com/s${PART + 1}</loc>`])
    expect(body).toContain('hreflang="nl" href="https://example.com/nl/s2"')
    for (const file of ['1.xml', '3.xml', '0.xml', 'x']) expect((await request(`plugins/seo/sitemap/${file}`)).status, file).toBe(404)
  })
  it('limits the next parts of a large sitemap, as anyone can ask for them', async () => {
    const answers = await Promise.all(Array.from({ length: 62 }, () => request('plugins/seo/sitemap/2.xml')))
    expect(answers.filter((a) => a.status === 429)).toHaveLength(2)
  })
})

describe('the tags of a page', () => {
  const asset = (id: string) => ({ _type: 'image', asset: { _type: 'reference', _ref: id } })
  const file = (id: string, mime = 'image/jpeg', ext = 'jpg') => cms.db.execute('INSERT INTO media_assets (id, storage_key, public_url, mime_type, size_bytes, meta_json, created_at) VALUES (?, ?, ?, ?, 1, ?, 1)', [id, id, `/api/cms/media/file/${id}.${ext}`, mime, JSON.stringify({ width: 2000, height: 1000, alt: `A ${id}` })])
  const settings = () => publish('settings', { _type: 'settings', title: 'Bakery', description: 'Bread.' })

  it('come from the search fields, then the page, then the site', async () => {
    await settings()
    await file('a')
    await page('about', { secret: asset('a'), description: 'Private!' })
    expect(await site.metadataFor({ _id: 'about' })).toMatchObject({ title: { absolute: 'about | Bakery' }, description: 'Bread.', openGraph: { siteName: 'Bakery', url: 'https://example.com/about' } })
    expect((await site.metadataFor({ _id: 'about' })).openGraph).not.toHaveProperty('images')
    await put('about', { _type: 'page', title: 'about', slug: slug('about'), intro: ' Who\nwe are ' })
    expect((await site.metadataFor({ _id: 'about' })).description).toBe('Who we are')
    await page('about', { intro: 'x', seo: { title: 'Exactly this', description: 'Own' } })
    expect(await site.metadataFor({ _id: 'about' })).toMatchObject({ title: { absolute: 'Exactly this' }, description: 'Own', openGraph: { title: 'Exactly this', description: 'Own' } })
    await page('home')
    expect((await site.metadataFor({ _id: 'home' })).title).toEqual({ absolute: 'Bakery' })
    expect(JSON.stringify(await site.metadataFor({ _id: 'about' }))).not.toContain('Private')
  })
  it('keep a page out of search engines', async () => {
    await page('about', { seo: { noIndex: true } })
    const tags = await site.metadataFor({ _id: 'about' })
    expect(tags.robots).toEqual({ index: false })
    expect(tags).not.toHaveProperty('alternates')
    expect(await site.metadataFor(undefined)).toEqual({})
    await expect(site.metadataFor({} as any)).rejects.toThrow('_id')
  })
  it('have the image, and a cropped one when an editor did that', async () => {
    for (const id of ['cover', 'own']) await file(id)
    await file('logo', 'image/svg+xml', 'svg')
    await page('about', { cover: asset('cover') })
    const shared = async () => ((await site.metadataFor({ _id: 'about' })).openGraph?.images as any)?.[0]
    expect(await shared()).toEqual({ url: expect.stringMatching(/^https:\/\/example\.com\/_next\/image\?url=%2Fapi%2Fcms%2Fmedia%2Ffile%2Fcover\.jpg&w=1200/), width: 1200, height: 600, alt: 'A cover' })
    await page('about', { cover: asset('cover'), seo: { image: { ...asset('own'), crop: { left: 0.5, right: 0, top: 0, bottom: 0 } } } })
    const { url, ...rest } = await shared()
    expect(rest).toEqual({ width: 1200, height: 630, alt: 'A own' })
    const path = new URL(url).searchParams.get('url')!
    expect(path).toMatch(/^\/api\/cms\/plugins\/seo\/image\/about\/[\da-f]{16}$/)
    // Only what is published now, and only from the site itself.
    const fetched = vi.fn(async () => new Response('no', { status: 500 }))
    vi.stubGlobal('fetch', fetched)
    vi.spyOn(log, 'warn').mockImplementation(() => {})
    const answer = await request(path.replace('/api/cms/', ''))
    expect([answer.status, answer.headers.get('location')]).toEqual([302, 'https://example.com/api/cms/media/file/own.jpg'])
    expect(String((fetched.mock.calls as any)[0][0])).toMatch(/^https:\/\/example\.com\//)
    expect((await request('plugins/seo/image/about/0000000000000000')).status).toBe(404)
    vi.unstubAllGlobals()
    await page('about', { cover: asset('logo') })
    expect(await shared()).toBeUndefined()
  })
})

describe('the fields', () => {
  it('only go to the types in the config, and can be used everywhere', async () => {
    const has = (name: string) => config.schema.getDocument(name)!.fields.some((f) => f.name === 'seo')
    expect(['page', 'post', 'note', 'customer', 'settings'].filter(has)).toEqual(['page', 'post'])
    expect(configWith().schema.names).not.toContain('seo')
    expect(contentModel({ config })).toMatch(/- seo: .*noIndex/)
    expect(generateTypes(config, []).text).toMatch(/noIndex\?: boolean/)
    await page('about', { seo: { _type: 'seo', title: 'T' } })
    expect(await cms.groq('*[_type == "page"][0].seo.title')).toBe('T')
  })
  it('say what is wrong in the config', () => {
    const fails = (options: SeoOptions, message: string) => expect(() => configWith(options)).toThrow(message)
    fails({ types: ['nope'] }, 'The plugin "seo" changes the type "nope", which does not exist')
    fails({ types: [{ name: 'page', image: 'nope' }] }, '"page" has no field "nope" to use as the image')
    fails({ types: [{ name: 'page', image: 'secret' }] }, '"page.secret" is private')
    fails({ settings: 'nope' }, 'there is no document type "nope"')
  })
  it('have tips for what is missing or too long', () => {
    const names = fallbacksOf(config.schema.getDocument('post'))
    expect(names).toEqual({ title: 'title', description: undefined, image: 'photos' })
    const tips = (document: object, mime?: string) => hintsOf(seoOf(document, '/x', names, { title: 'Site' }), mime)
    expect(tips({})).toEqual([expect.stringContaining('title'), expect.stringContaining('no description'), expect.stringContaining('no image')])
    const good = { title: 'x', photos: [{}, { asset: { _ref: 'a' } }], seo: { description: 'x' } }
    expect(tips(good)).toEqual([])
    expect(tips(good, 'image/svg+xml')).toEqual([expect.stringContaining('JPG')])
    expect(tips({ ...good, title: 'x'.repeat(60) })).toEqual([expect.stringContaining('67 characters')])
    expect(tips({ seo: { noIndex: true, image: { asset: {} } } })).toEqual([])
  })
})
