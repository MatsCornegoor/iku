import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { folderModel } from '@/cli/content-model'
import { applyContent } from '@/cli/content/apply'
import { loadConfig } from '@/cli/load-config'
import type { Session } from '@/core/auth'
import { type CmsConfig, defineConfig, pathFor } from '@/core/config'
import { log } from '@/core/log'
import { definePlugin, type Plugin, type PluginServer } from '@/core/plugins'
import { createHandlers } from '@/next/handlers'
import { SESSION_COOKIE } from '@/next/http'
import { type Cms, createCms } from '@/server/cms'
import { buildStructure, resolveStudio } from '@/studio/config'
import { createStructureBuilder } from '@/studio/structure'
import { tempDir, testDb } from './helpers'

const clear = vi.hoisted(() => vi.fn())
vi.mock('next/cache', () => ({ revalidateTag: clear, unstable_cache: (read: unknown) => read }))

const text = (name: string) => ({ name, type: 'string' as const })
const post = { name: 'post', type: 'document' as const, fields: [text('title')] }
const note = { name: 'note', type: 'document' as const, fields: [text('title')] }
const site = (plugins: Plugin[], more: Partial<CmsConfig> = {}) => defineConfig({ title: 'T', types: [post], plugins, ...more })
const fieldsOf = (config: ReturnType<typeof site>, type: string) => config.schema.getDocument(type)?.fields.map((f) => f.name)

describe('the parts of a plugin', () => {
  it('adds types and fields, with and without options', () => {
    const notes = definePlugin({ name: 'notes', types: [note] })
    const extra = definePlugin(({ field }: { field: string }) => ({ name: 'extra', adjust: { post: (type) => ({ ...type, fields: [...type.fields, text(field)] }), note: (type) => ({ ...type, title: 'Memo' }) } }))
    // The order does not matter: "extra" changes what "notes" adds.
    const config = site([extra({ field: 'mood' }), notes()])
    expect(fieldsOf(config, 'post')).toEqual(['title', 'mood'])
    expect(config.schema.getDocument('note')?.title).toBe('Memo')
    expect(folderModel(config)).toMatch(/mood[^]*note/)
    // The definitions of the site itself stay as they are.
    expect(post.fields).toHaveLength(1)
  })
  it('adds types that know the site, and that can be translated', () => {
    const config = site([{ name: 'a', types: ({ types, routes }) => [{ ...note, title: `${types.length} ${Object.keys(routes)}` }] }], { routes: { post: 'blog' }, translations: { languages: [{ id: 'en', title: 'English' }], types: ['note'] } })
    expect(config.schema.getDocument('note')?.title).toBe('1 post')
    expect(fieldsOf(config, 'note')).toContain('language')
  })
  it('changes nothing without plugins', () => {
    const { schema: a, ...one } = defineConfig({ title: 'T', types: [post] })
    const { schema: b, ...two } = site([])
    expect(one).toEqual(two)
    expect(a.names).toEqual(b.names)
  })
})

describe('mistakes', () => {
  const wrong = (...plugins: unknown[]) => () => site(plugins as Plugin[])
  it('names both plugins when they clash', () => {
    expect(wrong({ name: 'a' }, { name: 'b' }, { name: 'a' })).toThrow('Plugins 1 and 3 are both called "a"')
    expect(wrong({ name: 'a', types: [note] }, { name: 'b', types: [note] })).toThrow('The plugins "a" and "b" both add the type "note"')
    expect(wrong({ name: 'a', types: [post] })).toThrow('The plugin "a" adds the type "post", which this site already has')
  })
  it('names the plugin that something is wrong in', () => {
    expect(wrong({ name: 'a' }, { name: 'b', types: () => { throw new Error('Oops') } })).toThrow('The plugin "b" failed: Oops')
    expect(wrong({ name: 'a', types: [note] }, { name: 'b', types: [{ name: 'x', type: 'document', fields: [{ name: 'y', type: 'nope' }] }] })).toThrow(/The plugin "b" failed: [^]*unknown type "nope"/)
    expect(wrong({ name: 'b', adjust: { nope: (type: unknown) => type } })).toThrow('The plugin "b" changes the type "nope", which does not exist')
    expect(wrong({ name: 'b', adjust: { post: () => note } })).toThrow('The plugin "b" has to keep the name')
    expect(() => site([{ name: 'a' }], { types: [{ ...post, fields: [{ name: 'y', type: 'nope' }] }] })).toThrow(/^Invalid schema/)
  })
  it('explains a missing name and a forgotten call', () => {
    expect(wrong({ name: 'My plugin' })).toThrow('Plugin 1 needs a name of small letters')
    expect(wrong(definePlugin({ name: 'a' }))).toThrow('Plugin 1 has to be called')
  })
})

let cms: Cms
const open = async (...plugins: Plugin[]) => { cms = await createCms(site(plugins), { db: await testDb() }) }
const server = (name: string, part: PluginServer): Plugin => ({ name, server: () => part })
const publish = async (id: string, title: string) => cms.content.publish(id, (await cms.content.save(id, { _type: 'post', title }, (await cms.content.find(id))?.rev ?? null)).rev)
const live = async (id: string) => (await cms.content.find(id))?.published?.title

describe('events', () => {
  const seen: string[] = []
  const guard = server('guard', { events: {
    beforePublish: ({ document }) => { if (document.title === 'Bad') return 'Choose another title' },
    afterPublish: ({ id, document, previous }) => { seen.push(`${id}: ${previous?.title ?? '-'} > ${document.title}`) },
  } })
  beforeEach(async () => { seen.length = 0; await open(guard) })
  const imported = (id: string, title: string) => ({ id, draft: { _type: 'post', title }, published: { _type: 'post', title }, createdAt: 1, updatedAt: 1 })

  it('run around every way of publishing', async () => {
    await publish('a', 'One')
    await cms.content.applyAll([{ id: 'a', draft: { _type: 'post', title: 'Two' }, rev: (await cms.content.get('a')).rev, write: true, publish: true }, { id: 'b', draft: { _type: 'post', title: 'Draft' }, rev: null, write: true, publish: false }])
    await cms.content.importMany([imported('a', 'Three'), imported('c', 'New')], { replace: true })
    await cms.content.importMany([imported('a', 'Kept'), imported('c', 'Kept')])
    expect(seen).toEqual(['a: - > One', 'a: One > Two', 'a: Two > Three', 'c: - > New'])
  })
  it('can stop it with a message, before anything is written', async () => {
    await expect(publish('a', 'Bad')).rejects.toMatchObject({ status: 422, message: 'Choose another title', details: { markers: [{ level: 'error', message: 'Choose another title' }] } })
    const change = (id: string, title: string) => ({ id, draft: { _type: 'post', title }, rev: null, write: true, publish: true })
    await expect(cms.content.applyAll([change('x', 'Good'), change('y', 'Bad')])).rejects.toThrow('y: Choose another title')
    await expect(cms.content.importMany([imported('x', 'Good'), imported('y', 'Bad')])).rejects.toThrow('y: Choose another title')
    expect([await live('a'), await cms.content.find('x')]).toEqual([undefined, null])
    expect(seen).toEqual([])
  })
  it('stop a folder with content too, also in a dry run', async () => {
    const folder = tempDir()
    writeFileSync(join(folder, 'a.json'), '{"_id":"a","_type":"post","title":"Bad"}')
    const plan = await applyContent(cms, folder, { publish: true, dryRun: true })
    expect(plan.errors).toMatchObject([{ document: 'a', message: 'Choose another title' }])
    expect((await applyContent(cms, folder)).errors).toEqual([])
  })
  it('keep what is published when code afterwards fails, and name the plugin in the log', async () => {
    const error = vi.spyOn(log, 'error').mockImplementation(() => {})
    await open(server('broken', { events: { afterPublish: () => { throw new Error('Oops') } } }), guard)
    expect((await publish('a', 'One')).published?.title).toBe('One')
    expect(error.mock.calls[0]).toMatchObject(['plugin.failed', { plugin: 'broken', error: { message: 'Oops' } }])
    // The others still run.
    expect(seen).toEqual(['a: - > One'])
    error.mockRestore()
  })
  it('publish nothing when code before it fails, and name the plugin', async () => {
    await open(server('broken', { events: { beforePublish: () => { throw new Error('secret') } } }))
    await expect(publish('a', 'One')).rejects.toMatchObject({ status: 500, message: 'The plugin "broken" failed. The log of the server says why' })
    expect(await live('a')).toBeUndefined()
  })
})

describe('routes', () => {
  const tokens: Record<string, string> = {}
  const call = async (path: string, { as = '', method = 'GET' as 'GET' | 'POST', origin = 'http://localhost', body = undefined as string | undefined } = {}) => {
    const request = new NextRequest(`http://localhost/api/cms/plugins/${path}`, { method, body, headers: { host: 'localhost', origin, cookie: `${SESSION_COOKIE}=${tokens[as] ?? ''}` } })
    const response = await createHandlers(async () => cms)[method](request, { params: Promise.resolve({ path: ['plugins', ...path.split('/')] }) })
    return { status: response.status, body: await response.json() }
  }
  beforeEach(async () => {
    await open(server('forms', { routes: [
      { method: 'POST', path: 'send', access: 'public', handler: async ({ request, user }) => ({ got: await request.json(), user }) },
      { method: 'POST', path: 'large', access: 'public', maxBytes: 50_000, handler: async ({ request }) => (await request.text()).length },
      { method: 'GET', path: 'list/*', access: 'editor', handler: ({ params, user, config, clearCache }) => { clearCache(); return { params, name: user?.name, title: config.title } } },
      { method: 'GET', path: 'secret', access: 'admin', handler: () => ({}) },
      { method: 'GET', path: 'broken', access: 'public', handler: () => { throw new Error('secret') } },
    ] }), server('careless', { routes: [{ method: 'GET', path: 'x', handler: () => ({}) } as any] }))
    for (const role of ['admin', 'editor'] as const) {
      await cms.auth.createUser({ email: `${role}@example.com`, password: 'correct-horse', name: role, role })
      tokens[role] = (await cms.auth.login(`${role}@example.com`, 'correct-horse') as Session).token
    }
  })
  it('live under the name of the plugin, for whom they say', async () => {
    expect(await call('forms/send', { method: 'POST', body: '{"a":1}' })).toEqual({ status: 200, body: { got: { a: 1 }, user: null } })
    expect(await call('forms/list/x', { as: 'editor' })).toEqual({ status: 200, body: { params: ['x'], name: 'editor', title: 'T' } })
    expect(clear).toHaveBeenCalledOnce()
    const status = async (...args: Parameters<typeof call>) => (await call(...args)).status
    expect([await status('forms/list/x'), await status('forms/secret', { as: 'editor' }), await status('forms/secret', { as: 'admin' })]).toEqual([401, 403, 200])
    expect([await status('forms/nope'), await status('nope/send'), await status('forms'), await status('forms/send')]).toEqual([404, 404, 404, 405])
  })
  it('have the checks of the other routes', async () => {
    expect((await call('forms/send', { method: 'POST', body: '{}', origin: 'https://evil.example' })).status).toBe(403)
    expect((await call('forms/send', { method: 'POST', body: JSON.stringify('a'.repeat(20_000)) })).status).toBe(413)
    expect((await call('forms/large', { method: 'POST', body: 'a'.repeat(20_000) })).body).toBe(20_000)
    const { body } = await call('forms/broken')
    expect(body.error).toMatchObject({ code: 'plugin_failed', message: 'The plugin "forms" failed. The log of the server says why' })
    expect((await call('careless/x')).body.error.message).toContain('has to say who may use it')
  })
})

it('works from the command line, with the files of a project', async () => {
  const folder = tempDir()
  mkdirSync(join(folder, 'node_modules'))
  symlinkSync(join(import.meta.dirname, '..'), join(folder, 'node_modules/iku-cms'))
  const files = {
    'package.json': '{"type":"module"}',
    'iku.config.ts': `import { defineConfig } from 'iku-cms'\nimport { stop } from './stop'\nexport default defineConfig({ title: 'T', types: [{ name: 'post', type: 'document', fields: [{ name: 'title', type: 'string' }] }], plugins: [stop({ word: 'Bad' })] })`,
    'stop.ts': `import { definePlugin } from 'iku-cms'\nexport const stop = definePlugin(({ word }: { word: string }) => ({ name: 'stop', server: async () => (typeof window === 'undefined' ? (await import('./stop-server')).server(word) : {}), studio: () => (typeof window === 'undefined' ? {} : import('./screens-that-the-server-never-loads')) }))`,
    'stop-server.ts': `export const server = (word: string) => ({ events: { beforePublish: ({ document }: any) => document.title === word ? 'No' : undefined } })`,
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content)
  cms = await createCms(await loadConfig(join(folder, 'iku.config.ts')), { db: await testDb() })
  await expect(publish('a', 'Bad')).rejects.toThrow('No')
  await publish('a', 'Good')
  expect(await live('a')).toBe('Good')
})

it('gives a tool its own types, and leaves them out of the structure that is not written out', () => {
  const config = site([{ name: 'notes', types: [note] }])
  const user = { id: 'u', email: 'a@example.com', name: 'A', role: 'editor' as const }
  const titles = (ownTypes?: string[]) => {
    const studio = resolveStudio(config, { plugins: [{ name: 'notes', tools: [{ name: 'notes', title: 'Notes', component: () => null, options: { ownTypes } }] }] }, user, pathFor)
    return (buildStructure({}, studio).root as any).items.map((i: { title: string }) => i.title)
  }
  expect(titles()).toEqual(['Post', 'Note'])
  expect(titles(['note'])).toEqual(['Post'])
  expect(createStructureBuilder(config.schema).documentTypeListItems()).toHaveLength(2)
})
