import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { init } from '@/cli/init'
import { readSanity } from '@/cli/sanity'
import { createAuth, type Session } from '@/core/auth'
import { defineConfig } from '@/core/config'
import { openDb } from '@/core/db'
import { readEnv } from '@/core/env'
import { withIku } from '@/next/config'
import { createHandlers } from '@/next/handlers'
import { SESSION_COOKIE } from '@/next/http'
import { createBudget } from '@/server/budget'
import { type Cms, createCms } from '@/server/cms'
import { tempDir, testDb } from './helpers'

vi.mock('next/headers', () => ({ draftMode: async () => ({ enable() {}, disable() {} }), cookies: async () => ({ set() {} }) }))

let cms: Cms
let token: string
const config = defineConfig({ title: 'T', types: [{ name: 'note', type: 'document', fields: [{ name: 'title', type: 'string' }] }] as any })
beforeAll(async () => {
  cms = await createCms(config, { db: await testDb(), env: readEnv({ CLIENT_IP_HEADER: 'x-forwarded-for' }) })
  await cms.auth.createUser({ email: 'ann@example.com', name: 'Ann', role: 'editor', password: 'correct horse' })
  token = (await cms.auth.login('ann@example.com', 'correct horse') as Session).token
})
const handlers = createHandlers(async () => cms)
const send = async (path: string, { headers = {}, ...init }: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: any; duplex?: 'half' } = {}) => {
  const request = new NextRequest(`http://localhost/api/cms/${path}`, { ...init, headers: { cookie: `${SESSION_COOKIE}=${token}`, ...headers } })
  return handlers[init.method ?? 'GET'](request, { params: Promise.resolve({ path: request.nextUrl.pathname.split('/').slice(3) }) })
}

describe('requests', () => {
  it('stops reading a body that is too large', async () => {
    let sent = 0
    const endless = new ReadableStream({ pull(c) { sent += 65_536; c.enqueue(new Uint8Array(65_536).fill(97)) } })
    expect((await send('auth/login', { method: 'POST', body: endless, duplex: 'half' })).status).toBe(413)
    expect(sent).toBeLessThan(500_000)
  })
  it('does not answer links on other sites', async () => {
    const from = (site: string, path = 'documents') => send(path, { headers: { 'sec-fetch-site': site } }).then((r) => r.status)
    expect(await from('cross-site')).toBe(403)
    expect(await from('same-origin')).toBe(200)
    expect(await from('cross-site', 'content/note')).toBe(200)
  })
  it('only goes to pages of this site after turning on the preview', async () => {
    const to = async (path: string) => (await send(`preview?path=${encodeURIComponent(path)}`)).headers.get('location')
    expect(await to('/blog/x?a=1')).toBe('/blog/x?a=1')
    for (const path of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', 'https://evil.example']) expect(await to(path), JSON.stringify(path)).toBe('/')
  })
  it('gives no server error for odd input', async () => {
    expect((await send('content/note?order=constructor')).status).toBe(200)
    expect((await send('documents/x/versions/abc')).status).toBe(404)
    expect((await send(`content/note?filter=${encodeURIComponent(JSON.stringify(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}`, 1]))))}`)).status).toBe(400)
  })
})

describe('GROQ', () => {
  it('stops a query that takes too long', async () => {
    await cms.content.importMany(Array.from({ length: 250 }, (_, i) => ({ id: `n${i}`, draft: { _type: 'note', title: 'x' }, published: null, createdAt: 1, updatedAt: 1 })))
    const start = performance.now()
    await expect(cms.groq('count(*[count(*[_id != ^._id && count(*[_id != ^._id]) > 0]) > 0])', {}, { perspective: 'draft', maxMs: 300 })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('stopped after') })
    expect(performance.now() - start).toBeLessThan(2000)
    expect(await cms.groq('count(*[_type == "note"])', {}, { perspective: 'draft', maxMs: 3000 })).toBe(250)
  })
  it('keeps ids with a dot from visitors, also through a reference', async () => {
    const live = (id: string, more = {}) => ({ id, draft: { _type: 'note', title: id, ...more }, published: { _type: 'note', title: id, ...more }, createdAt: 1, updatedAt: 1, publishedAt: 1 })
    await cms.content.importMany([live('private.a'), live('open', { about: { _type: 'reference', _ref: 'private.a' } })])
    const query = '{ "all": *[_type == "note"]._id, "followed": *[_id == "open"][0].about->title }'
    expect(await cms.groq(query, {}, { publicOnly: true })).toEqual({ all: ['open'], followed: null })
    expect(await cms.groq(query)).toEqual({ all: ['open', 'private.a'], followed: 'private.a' })
  })
})

it('does not show visitors when a draft was changed', async () => {
  await cms.content.publish('seen', (await cms.content.save('seen', { _type: 'note', title: 'a' }, null)).rev)
  const get = async () => (await (await send('content/note?filter={"title":"a"}')).json()).items[0]._updatedAt
  const before = await get()
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 3_600_000 })
  await cms.content.save('seen', { _type: 'note', title: 'b' }, (await cms.content.get('seen')).rev)
  vi.useRealTimers()
  expect(await get()).toBe(before)
})

describe('signing in', () => {
  it('does not let someone else lock an account, and limits one address over many accounts', async () => {
    const auth = createAuth(await testDb())
    await auth.createUser({ email: 'bo@example.com', name: 'Bo', role: 'editor', password: 'correct horse' })
    for (let i = 0; i < 11; i++) await auth.login('bo@example.com', 'wrong', '6.6.6.6').catch(() => {})
    await expect(auth.login('bo@example.com', 'correct horse', '6.6.6.6')).rejects.toMatchObject({ status: 429 })
    expect(await auth.login('bo@example.com', 'correct horse', '1.1.1.1')).toHaveProperty('token')
    const codes = new Set<string>()
    for (let i = 0; i < 45; i++) await auth.login(`user${i}@example.com`, 'wrong', '6.6.6.6').catch((e) => codes.add(e.code))
    expect(codes).toContain('rate_limited')
    // Checking a password is slow on purpose, and this does it more than fifty times.
  }, 60_000)
  it('refuses a flood instead of piling up work', async () => {
    const auth = createAuth(await testDb())
    const results = await Promise.all(Array.from({ length: 60 }, (_, i) => auth.login(`flood${i}@example.com`, 'x').catch((e) => e.code)))
    expect(new Set(results)).toEqual(new Set(['invalid_login', 'busy']))
  }, 20_000)
})

describe('files', () => {
  it('refuses links in a Sanity export', async () => {
    const [secret, root] = [tempDir(), tempDir()]
    writeFileSync(join(secret, 'key.png'), 'private')
    mkdirSync(join(root, 'export'))
    writeFileSync(join(root, 'export', 'data.ndjson'), JSON.stringify({ _id: 'a', _type: 'note' }))
    symlinkSync(secret, join(root, 'export', 'images'))
    await expect(readSanity({ file: join(root, 'export') })).rejects.toThrow('outside its own folder')
    execFileSync('tar', ['-czf', join(root, 'x.tar.gz'), '-C', root, 'export'])
    await expect(readSanity({ file: join(root, 'x.tar.gz') })).rejects.toThrow('contains a link')
  })
  it('makes a new database readable for its owner only', () => {
    const file = join(tempDir(), 'new', 'cms.db')
    openDb(`file:${file}`).close()
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
})

describe('rules for who may change something', () => {
  const admins = ({ currentUser }: any) => currentUser?.role !== 'admin'
  const ann = { id: 'a', email: 'ann@example.com', name: 'Ann', role: 'editor' as const }
  const boss = { ...ann, id: 'b', role: 'admin' as const }
  const rules = defineConfig({ title: 'T', types: [
    { name: 'note', type: 'document', fields: [
      { name: 'title', type: 'string' }, { name: 'price', type: 'number', readOnly: admins, initialValue: 5 }, { name: 'internal', type: 'string', hidden: admins },
      { name: 'code', type: 'string', readOnly: true }, { name: 'locked', type: 'boolean' }, { name: 'text', type: 'string', readOnly: ({ document }: any) => document.locked },
      { name: 'kind', type: 'string' }, { name: 'url', type: 'string', hidden: ({ parent }: any) => parent?.kind !== 'url' },
      { name: 'rows', type: 'array', of: [{ type: 'object', name: 'row', fields: [{ name: 'label', type: 'string' }, { name: 'fee', type: 'number', readOnly: admins }] }] },
    ] },
    { name: 'law', type: 'document', readOnly: admins, fields: [{ name: 'title', type: 'string' }] },
  ] as any })
  let store: Cms['content']
  beforeAll(async () => { store = (await createCms(rules, { db: await testDb(), env: readEnv({}) })).content })
  const refused = { status: 403, code: 'read_only' }

  it('holds an editor to them, and not an admin', async () => {
    const row = { _key: 'r', _type: 'row', label: 'x', fee: 1 }
    const base = { _type: 'note', title: 'One', price: 5, internal: 'secret', code: 'A', rows: [row] }
    let { rev } = await store.save('n', base, null, { user: boss })
    for (const change of [{ price: 6 }, { price: undefined }, { internal: 'x' }, { code: 'B' }, { rows: [{ ...row, fee: 2 }] }, { rows: [row, { _key: 'new', _type: 'row', fee: 9 }] }])
      await expect(store.save('n', { ...base, ...change }, rev, { user: ann }), JSON.stringify(change)).rejects.toMatchObject(refused)
    ;({ rev } = await store.save('n', { ...base, title: 'Two', kind: 'page', rows: [{ ...row, label: 'y' }, { _key: 'new', _type: 'row', label: 'z' }] }, rev, { user: ann }))
    ;({ rev } = await store.save('n', { ...base, price: 6 }, rev, { user: boss }))
    // An older version would bring the old price back.
    const [, older] = await store.versions('n')
    await expect(store.restore('n', older.id, rev, ann)).rejects.toMatchObject(refused)
  })
  it('allows what the form allows', async () => {
    let { rev } = await store.save('m', { _type: 'note', price: 5, text: 'a', kind: 'url', url: '/x' }, null, { user: ann })
    ;({ rev } = await store.save('m', { _type: 'note', price: 5, text: 'b', locked: true, kind: 'page' }, rev, { user: ann }))
    await expect(store.save('m', { _type: 'note', price: 5, text: 'c', locked: true, kind: 'page' }, rev, { user: ann })).rejects.toMatchObject(refused)
    ;({ rev } = await store.save('m', { _type: 'note', price: 5, text: 'c', locked: false, kind: 'page', code: 'first' }, rev, { user: ann }))
    await expect(store.save('new', { _type: 'note', price: 1 }, null, { user: ann })).rejects.toMatchObject(refused)
  })
  it('covers whole documents', async () => {
    await expect(store.save('l1', { _type: 'law', title: 'x' }, null, { user: ann })).rejects.toMatchObject(refused)
    const { rev } = await store.save('l2', { _type: 'law', title: 'x' }, null, { user: boss })
    await expect(store.save('l2', { _type: 'law', title: 'y' }, rev, { user: ann })).rejects.toMatchObject(refused)
    await expect(store.remove('l2', ann)).rejects.toMatchObject(refused)
    await store.remove('l2', boss)
  })
})

describe('limits', () => {
  it('lets the owner in while someone else guesses the password', async () => {
    const auth = createAuth(await testDb())
    await auth.createUser({ email: 'own@example.com', name: 'Own', role: 'editor', password: 'correct horse' })
    await auth.createUser({ email: 'other@example.com', name: 'Other', role: 'editor', password: 'correct horse' })
    const { device } = await auth.login('own@example.com', 'correct horse') as Session
    for (let i = 0; i < 11; i++) await auth.login('own@example.com', 'wrong').catch(() => {})
    await expect(auth.login('own@example.com', 'correct horse')).rejects.toMatchObject({ status: 429 })
    const next = await auth.login('own@example.com', 'correct horse', undefined, device.token) as Session
    expect(next.device.token).not.toBe(device.token)
    // It only counts for the account that signed in there, and it has a limit of its own.
    for (let i = 0; i < 11; i++) await auth.login('other@example.com', 'wrong', undefined, next.device.token).catch(() => {})
    await expect(auth.login('other@example.com', 'correct horse', undefined, next.device.token)).rejects.toMatchObject({ status: 429 })
    for (let i = 0; i < 10; i++) await auth.login('own@example.com', 'wrong', undefined, next.device.token).catch(() => {})
    await expect(auth.login('own@example.com', 'correct horse', undefined, next.device.token)).rejects.toMatchObject({ status: 429 })
  }, 30_000)
  it('stops a visitor who asks too much, and nobody else', async () => {
    const from = (ip: string) => send('content/note?limit=1', { headers: { 'x-forwarded-for': ip } }).then((r) => r.status)
    for (let i = 0; i < 600; i++) await from('7.7.7.7')
    expect(await from('7.7.7.7')).toBe(429)
    expect(await from('8.8.8.8')).toBe(200)
  }, 30_000)
  it('counts the time that work takes, per minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const budget = createBudget(100, 'busy')
    budget.spend('a', 100)
    expect(() => budget.assert('a')).toThrow('busy')
    budget.assert('b')
    vi.setSystemTime(Date.now() + 61_000)
    budget.assert('a')
    vi.useRealTimers()
  })
  it('believes the address that Vercel gives', () => {
    expect(readEnv({ VERCEL: '1' }).CLIENT_IP_HEADER).toBe('x-real-ip')
    expect(readEnv({}).CLIENT_IP_HEADER).toBeUndefined()
  })
})

describe('new and existing projects', () => {
  it('closes a database file that others could read', () => {
    const file = join(tempDir(), 'open.db')
    writeFileSync(file, '', { mode: 0o644 })
    openDb(`file:${file}`).close()
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
  it('adds the headers to the config of Next.js', async () => {
    const project = (config?: [string, string]) => { const dir = tempDir(); mkdirSync(join(dir, 'app')); if (config) writeFileSync(join(dir, config[0]), config[1]); return dir }
    const usual = project(['next.config.ts', "import type { NextConfig } from 'next'\n\nconst nextConfig: NextConfig = {}\n\nexport default nextConfig;\n"])
    expect((await init(usual)).changed).toBe('next.config.ts')
    expect(readFileSync(join(usual, 'next.config.ts'), 'utf8')).toContain('export default withIku(nextConfig)')
    expect(await init(usual)).toMatchObject({ written: [] })
    expect((await init(project())).written).toContain('next.config.ts')
    expect((await init(project(['next.config.js', 'module.exports = {}']))).advice).toContain('withIku')
    const [first, own] = await withIku({ headers: async () => [{ source: '/x', headers: [] }] }).headers!()
    expect(first.headers).toContainEqual(expect.objectContaining({ value: expect.stringContaining("frame-ancestors 'self'") }))
    expect(own.source).toBe('/x')
  })
})
