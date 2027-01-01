import { beforeEach, describe, expect, it, vi } from 'vitest'
import demo from '../../../apps/demo/src/iku.config'
import { defineConfig } from '@/core/config'
import { log } from '@/core/log'
import { validateDocument } from '@/core/schema'
import { createSite } from '@/next/site'
import { redirects } from '@/plugins/redirects'
import { type Cms, createCms } from '@/server/cms'
import { testDb } from './helpers'

vi.mock('next/cache', () => ({ revalidateTag: () => {}, unstable_cache: (read: unknown) => read }))

const slug = (current: string) => ({ _type: 'slug', current })
const types = ['page', 'post', 'author'].map((name) => ({ name, type: 'document' as const, fields: [{ name: 'title', type: 'string' as const }, { name: 'slug', type: 'slug' as const }] }))
const config = defineConfig({
  title: 'T', types, routes: { page: '', post: 'blog' }, plugins: [redirects()],
  translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['post'] },
})
let cms: Cms
beforeEach(async () => { cms = await createCms(config, { db: await testDb() }) })

const write = async (id: string, document: object) => cms.content.publish(id, (await cms.content.save(id, document as any, (await cms.content.find(id))?.rev ?? null)).rev)
const post = (id: string, current: string, more: object = {}) => write(id, { _type: 'post', title: id, slug: slug(current), ...more })
const toUrl = (from: string, url: string, more: object = {}) => write(`r${from}`.replace(/\W/g, '-'), { _type: 'redirect', slug: from, target: 'url', url, ...more })
const toPage = (from: string, id: string) => write(`r${from}`.replace(/\W/g, '-'), { _type: 'redirect', slug: from, target: 'page', page: { _type: 'reference', _ref: id, _weak: true } })
const at = async (path: string) => (await cms.plugins.notFound(path))?.to
const saved = async () => (await cms.content.list({ type: 'redirect', order: [{ field: 'slug' }] })).items.map((r) => r.published?.slug)

describe('a page that moves', () => {
  it('can be found at every address it had, in one step', async () => {
    await post('a', 'one')
    expect(await saved()).toEqual([])
    await post('a', 'two')
    expect(await cms.plugins.notFound('/blog/one')).toEqual({ to: '/blog/two', permanent: true })
    await post('a', 'three')
    expect([await at('/blog/one'), await at('/blog/two')]).toEqual(['/blog/three', '/blog/three'])
  })
  it('can move back, and around again', async () => {
    for (const s of ['one', 'two', 'one']) await post('a', s)
    expect(await saved()).toEqual(['/blog/two'])
    expect([await at('/blog/two'), await at('/blog/one')]).toEqual(['/blog/one', undefined])
    for (const s of ['two', 'three', 'one', 'two']) await post('a', s)
    expect(await saved()).toEqual(['/blog/one', '/blog/three'])
    expect([await at('/blog/one'), await at('/blog/three')]).toEqual(['/blog/two', '/blog/two'])
  })
  it('only counts once the new address is published', async () => {
    const { rev } = await post('a', 'one')
    await cms.content.save('a', { _type: 'post', slug: slug('draft') }, rev)
    expect([await saved(), await at('/blog/one')]).toEqual([[], undefined])
  })
  it('counts its language, and every way of publishing', async () => {
    await post('a', 'one')
    await cms.content.applyAll([{ id: 'a', draft: { _type: 'post', title: 'a', slug: slug('one'), language: 'nl' }, rev: (await cms.content.get('a')).rev, write: true, publish: true }])
    expect(await at('/blog/one')).toBe('/nl/blog/one')
    const nl = { _type: 'post', title: 'a', slug: slug('een'), language: 'nl' }
    await cms.content.importMany([{ id: 'a', draft: nl, published: nl, createdAt: 1, updatedAt: 1 }], { replace: true })
    expect([await at('/blog/one'), await at('/nl/blog/one')]).toEqual(['/nl/blog/een', '/nl/blog/een'])
  })
  it('leaves documents without a page alone', async () => {
    for (const s of ['one', 'two']) await write('a', { _type: 'author', slug: slug(s) })
    for (const s of ['one', 'two']) await post('private.a', s)
    expect(await saved()).toEqual([])
  })
  it('leads to the last page that left an address', async () => {
    await post('a', 'one'); await post('a', 'two')
    // Another page takes the old address, and leaves it too.
    await post('b', 'one'); await post('b', 'three')
    expect([await at('/blog/one'), (await saved()).length]).toEqual(['/blog/three', 1])
    await toUrl('/blog/three', '/sale')
    await post('b', 'four')
    expect(await at('/blog/three')).toBe('/blog/four')
  })
  it('still goes online when its old address cannot be kept', async () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    await post('a', 'a%20b')
    expect((await post('a', 'two')).published?.slug.current).toBe('two')
    expect(error.mock.calls[0]).toMatchObject(['plugin.failed', { plugin: 'redirects' }])
    expect(await saved()).toEqual([])
    error.mockRestore()
  })
})

it('keeps quiet about a page that is not online', async () => {
  await post('a', 'one')
  let { rev } = await post('a', 'two')
  ;({ rev } = await cms.content.unpublish('a', rev))
  ;({ rev } = await cms.content.save('a', { _type: 'post', slug: slug('secret') }, rev))
  expect(await at('/blog/one')).toBeUndefined()
  await cms.content.publish('a', rev)
  expect(await at('/blog/one')).toBe('/blog/secret')
  await cms.content.remove('a')
  expect(await at('/blog/one')).toBeUndefined()
})

describe('a redirect by hand', () => {
  it('leads to a page or an address, for good or for now', async () => {
    await post('a', 'één twee'.replace(' ', '-'))
    await toPage('/old', 'a')
    await toUrl('/sale', '/shop?tag=a b#top', { permanent: false })
    await toUrl('/partner', 'https://example.com/caf%C3%A9')
    expect(await cms.plugins.notFound('/old')).toEqual({ to: '/blog/%C3%A9%C3%A9n-twee', permanent: true })
    expect(await cms.plugins.notFound('/sale')).toEqual({ to: '/shop?tag=a%20b#top', permanent: false })
    expect(await at('/partner')).toBe('https://example.com/caf%C3%A9')
    expect(await at('/other')).toBeUndefined()
  })
  it('only counts when it is published', async () => {
    await cms.content.save('r', { _type: 'redirect', slug: '/old', target: 'url', url: '/new' }, null)
    expect(await at('/old')).toBeUndefined()
  })
  it('has to be a path and a safe address', async () => {
    const problems = async (from: string, url = '/new') => (await validateDocument(config.schema, { _type: 'redirect', slug: from, target: 'url', url })).markers.map((m) => m.path[0])
    for (const from of ['old', 'https://example.com/old', '//old', '/old/', '/old?a=1', '/old#a', '/a\\b', '/caf%C3%A9', '']) expect(await problems(from), from).toEqual(['slug'])
    for (const from of ['/old', '/', '/a/b', '/café', '/100%']) expect(await problems(from), from).toEqual([])
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', '/\t/evil.example', 'evil.example', 'mailto:a@example.com', '']) {
      expect(new Set(await problems('/old', url)), url).toEqual(new Set(['url']))
      // Also when it got here without that check.
      const draft = { _type: 'redirect', slug: '/old', target: 'url', url }
      await cms.content.importMany([{ id: 'r', draft, published: draft, createdAt: 1, updatedAt: 1 }], { replace: true })
      expect(await at('/old'), url).toBeUndefined()
    }
  })
  it('cannot be there twice', async () => {
    await toUrl('/old', '/new')
    await expect(write('other', { _type: 'redirect', slug: '/old', target: 'url', url: '/else' })).rejects.toThrow('already uses the slug "/old"')
  })
  it('cannot lead back to itself', async () => {
    const loop = 'leads back to itself'
    await post('a', 'one')
    await expect(toPage('/blog/one', 'a')).rejects.toThrow(loop)
    await expect(toUrl('/x', '/x?again#1')).rejects.toThrow(loop)
    await expect(toUrl('/x', '/y/../x/')).rejects.toThrow(loop)
    await toUrl('/x', '/y'); await toUrl('/y', '/z')
    await expect(toUrl('/z', '/x')).rejects.toThrow(loop)
    vi.stubEnv('SITE_URL', 'https://example.com')
    await expect(toUrl('/z', 'https://example.com/x')).rejects.toThrow(loop)
    vi.unstubAllEnvs()
    // Without the check, nothing happens instead of going in circles.
    const draft = { _type: 'redirect', slug: '/z', target: 'url', url: '/x' }
    await cms.content.importMany([{ id: 'z', draft, published: null, createdAt: 1, updatedAt: 1 }])
    await cms.db.execute('UPDATE documents SET published_json = draft_json WHERE id = ?', ['z'])
    expect([await at('/x'), await at('/y'), await at('/z')]).toEqual([undefined, undefined, undefined])
  })
  it('is not for visitors to read', () => {
    for (const { schema } of [config, demo]) expect(schema.getDocument('redirect')).toMatchObject({ publicApi: false, ai: false })
  })
})

describe('notFound on the site', () => {
  const digest = async (path: string, site = config) => createSite(async () => cms, site).notFound(path).catch((e: { digest: string }) => e.digest)
  it('goes to the new address, or gives a 404', async () => {
    await post('a', 'one'); await post('a', 'two')
    await toUrl('/sale', '/shop', { permanent: false })
    expect(await digest('blog/one')).toBe('NEXT_REDIRECT;replace;/blog/two;308;')
    expect(await digest('/blog/one/')).toBe('NEXT_REDIRECT;replace;/blog/two;308;')
    expect(await digest('/sale')).toBe('NEXT_REDIRECT;replace;/shop;307;')
    for (const path of ['/nope', '/blog/two', '//evil.example', '']) expect(await digest(path), path).toBe('NEXT_HTTP_ERROR_FALLBACK;404')
  })
  it('does not look anything up without plugins', async () => {
    const plain = defineConfig({ title: 'T', types, routes: { post: 'blog' } })
    const getCms = vi.fn()
    await createSite(getCms, plain).notFound('/blog/one').catch(() => {})
    expect(getCms).not.toHaveBeenCalled()
  })
})

it('needs to know where pages live', () => {
  expect(() => defineConfig({ title: 'T', types, plugins: [redirects()] })).toThrow('The plugin "redirects" failed: add `routes` to the config')
})
