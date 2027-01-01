import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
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
import { assistantTools } from '@/server/assistant'
import { type Cms, createCms } from '@/server/cms'
import { tempDir, testDb } from './helpers'

vi.mock('next/headers', () => ({ draftMode: async () => ({ enable() {}, disable() {} }), cookies: async () => ({ set() {} }) }))

let cms: Cms
let token: string
const config = defineConfig({ title: 'T', types: [{ name: 'note', type: 'document', fields: [{ name: 'title', type: 'string' }] }, { name: 'product', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }, { name: 'related', type: 'array', of: [{ type: 'reference', to: [{ type: 'product' }] }] }, { name: 'images', type: 'array', of: [{ type: 'image' }] }] }] as any })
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

describe('a forwarded host', () => {
  afterEach(() => { vi.unstubAllEnvs() })
  const from = (origin: string, forwarded: string) => send('groq', { method: 'POST', headers: { host: 'internal:3000', origin, 'x-forwarded-host': forwarded }, body: '{"query":"1"}' }).then((r) => r.status)
  it('counts without SITE_URL, for a proxy that changes the host', async () => {
    vi.stubEnv('SITE_URL', '')
    expect(await from('https://example.com', 'example.com')).toBe(200)
    expect(await from('https://evil.example', 'example.com')).toBe(403)
  })
  it('does not count with it', async () => {
    vi.stubEnv('SITE_URL', 'https://example.com')
    expect(await from('https://example.com', 'other.example')).toBe(200)
    expect(await from('http://internal:3000', 'other.example')).toBe(200)
    expect(await from('https://evil.example', 'evil.example')).toBe(403)
  })
})

describe('expand for visitors', () => {
  const add = (prefix: string, count: number, more: object = {}) => cms.content.importMany(Array.from({ length: count }, (_, i) => {
    const draft = { _type: 'product', title: prefix, slug: { _type: 'slug', current: `${prefix}${i}` }, related: Array.from({ length: count }, (_, n) => ({ _type: 'reference', _key: `k${n}`, _ref: `${prefix}${n}` })), ...more }
    return { id: `${prefix}${i}`, draft, published: draft, createdAt: 1, updatedAt: 1 }
  }))
  const levels = (n: number) => Array.from({ length: n }, (_, i) => Array(i + 1).fill('related').join('.'))
  const get = async (path: string, expand: string[]) => { const r = await send(`content/product${path}expand=${expand}`); return { status: r.status, body: await r.json() } }
  const mine = (prefix: string) => `?filter=${encodeURIComponent(JSON.stringify({ title: prefix }))}&`

  it('follows documents that refer to each other', async () => {
    await add('loop', 2)
    const { status, body } = await get('/loop0?', levels(6))
    expect(status).toBe(200)
    let at = body
    for (let i = 0; i < 6; i++) { expect(at.related.map((d: any) => d._id)).toEqual(['loop0', 'loop1']); at = at.related[1] }
    expect(at.related[0]).toMatchObject({ _ref: 'loop0' })
  })
  it('refuses long paths', async () => {
    const { status, body } = await get('/loop0?', levels(7))
    expect(status).toBe(400)
    expect(body.error.message).toContain('at most 6 parts')
  })
  it('counts every place where a document appears, and the length of the list', async () => {
    await add('many', 8)
    expect((await get('/many0?', levels(4))).status).toBe(200)
    expect((await get('/many0?', levels(5))).status).toBe(400)
    expect((await get(mine('many'), levels(3))).status).toBe(200)
    expect((await get(mine('many'), levels(4))).status).toBe(400)
  })
  it('refuses large documents before reading them', async () => {
    await add('big', 4, { text: 'x'.repeat(400_000) })
    expect((await get('/big0?', levels(1))).status).toBe(200)
    const read = vi.spyOn(cms.db, 'execute')
    expect((await get('/big0?', levels(2))).status).toBe(400)
    // Once for the first level, and not for the second.
    expect(read.mock.calls.filter(([sql]) => sql.startsWith('SELECT * FROM documents WHERE id IN'))).toHaveLength(1)
    read.mockRestore()
  })
  it('counts what is known about files', async () => {
    await cms.db.execute('INSERT INTO media_assets (id, storage_key, public_url, mime_type, size_bytes, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ['pic', 'pic', '/pic.png', 'image/png', 1, JSON.stringify({ description: 'x'.repeat(2000) }), 1])
    await add('pics', 8, { images: Array.from({ length: 40 }, (_, i) => ({ _type: 'image', _key: `i${i}`, asset: { _type: 'reference', _ref: 'pic' } })) })
    expect((await get('/pics0?', levels(1))).status).toBe(200)
    expect((await get(mine('pics'), levels(1))).status).toBe(400)
    // Nothing changes for a list as it is.
    expect((await get(mine('pics'), [])).status).toBe(200)
  })
  it('does not count what it does not show', async () => {
    const draft = { _type: 'product', title: 'x', text: 'x'.repeat(900_000) }
    await cms.content.importMany([{ id: 'private.big', draft, published: draft, createdAt: 1, updatedAt: 1 }])
    const related = Array.from({ length: 8 }, (_, i) => ({ _type: 'reference', _key: `k${i}`, _ref: 'private.big' }))
    await add('shy', 1, { related })
    const { status, body } = await get('/shy0?', levels(1))
    expect([status, body.related]).toEqual([200, Array(8).fill(null)])
  })
  it('leaves the code of a site alone', async () => {
    expect((await cms.content.query({ type: 'product', filter: { slug: 'many0' }, expand: levels(5) })).items).toHaveLength(1)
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
      { name: 'body', type: 'array', of: [{ type: 'block', of: [{ type: 'object', name: 'offer', fields: [{ name: 'label', type: 'string' }, { name: 'fee', type: 'number', readOnly: admins }] }], marks: { annotations: [{ name: 'link', type: 'object', fields: [{ name: 'href', type: 'url' }, { name: 'partner', type: 'string', readOnly: admins }] }] } }] },
    ] },
    { name: 'law', type: 'document', readOnly: admins, fields: [{ name: 'title', type: 'string' }] },
    { name: 'memo', type: 'document', hidden: admins, initialValue: () => ({ title: 'x' }), fields: [{ name: 'title', type: 'string' }] },
  ] as any, translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['note', 'law'] } })
  let all: Cms
  let store: Cms['content']
  beforeAll(async () => { all = await createCms(rules, { db: await testDb(), env: readEnv({}) }); store = all.content })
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
    // Also when it is hidden, and when its initial value is calculated.
    await expect(store.save('m1', { _type: 'memo', title: 'x' }, null, { user: ann })).rejects.toMatchObject(refused)
    const memo = await store.save('m2', { _type: 'memo', title: 'x' }, null, { user: boss })
    await expect(store.publish('m2', memo.rev, ann)).rejects.toMatchObject(refused)
    await expect(store.remove('m2', ann)).rejects.toMatchObject(refused)
  })
  it('covers objects and links in rich text', async () => {
    const body = (fee: number, partner: string, label = 'x') => [{ _type: 'block', _key: 'b', children: [{ _type: 'offer', _key: 'o', label, fee }, { _type: 'span', _key: 's', text: 'a', marks: ['l'] }], markDefs: [{ _type: 'link', _key: 'l', href: 'https://example.com', partner }] }]
    const { rev } = await store.save('rich', { _type: 'note', price: 5, body: body(1, 'A') }, null, { user: boss })
    for (const changed of [body(2, 'A'), body(1, 'B')]) await expect(store.save('rich', { _type: 'note', price: 5, body: changed }, rev, { user: ann })).rejects.toMatchObject(refused)
    await store.save('rich', { _type: 'note', price: 5, body: body(1, 'A', 'y') }, rev, { user: ann })
  })

  describe('when publishing', () => {
    it('leaves the change of an admin to an admin', async () => {
      const base = { _type: 'note', title: 'One', price: 5, rows: [{ _key: 'r', _type: 'row', label: 'x', fee: 1 }] }
      let { rev } = await store.publish('p1', (await store.save('p1', base, null, { user: boss })).rev, boss)
      for (const [change, field] of [[{ price: 6 }, 'Price'], [{ internal: 'x' }, 'Internal'], [{ rows: [{ ...base.rows[0], fee: 2 }] }, 'Fee']] as const) {
        ;({ rev } = await store.save('p1', { ...base, ...change }, rev, { user: boss }))
        // Also after a change of their own on top of it.
        ;({ rev } = await store.save('p1', { ...base, ...change, title: 'Two' }, rev, { user: ann }))
        await expect(store.publish('p1', rev, ann)).rejects.toMatchObject({ ...refused, message: `An admin has to publish this, because "${field}" was changed` })
      }
      expect((await store.get('p1')).published).toMatchObject({ title: 'One', price: 5 })
      expect((await store.publish('p1', rev, boss)).published).toMatchObject({ title: 'Two', rows: [{ fee: 2 }] })
    })
    it('allows what an editor may change, and a new document with its initial values', async () => {
      const { rev } = await store.publish('p2', (await store.save('p2', { _type: 'note', title: 'a', price: 5 }, null, { user: ann })).rev, ann)
      await store.publish('p2', (await store.save('p2', { _type: 'note', title: 'b', price: 5 }, rev, { user: ann })).rev, ann)
      await expect(store.publish('p3', (await store.save('p3', { _type: 'note', price: 9 }, null, { user: boss })).rev, ann)).rejects.toMatchObject(refused)
    })
    it('allows a field that a plugin filled in, also again', async () => {
      let { rev } = await store.publish('p4', (await store.save('p4', { _type: 'note', price: 5, code: 'A' }, null, { user: ann })).rev, ann)
      // Written by a script, as nobody can change it in the form.
      for (const [code, who] of [['B', ann], ['C', boss]] as const) ({ rev } = await store.publish('p4', (await store.save('p4', { _type: 'note', price: 5, code }, rev)).rev, who))
    })
    it('allows a text from before the document was locked', async () => {
      const locked = { _type: 'note', price: 5, locked: true }
      let { rev } = await store.publish('p5', (await store.save('p5', { ...locked, text: 'a' }, null, { user: ann })).rev, ann)
      for (const [text, who] of [['b', ann], ['c', boss]] as const) {
        ;({ rev } = await store.save('p5', { ...locked, locked: false, text: (await store.get('p5')).draft.text }, rev, { user: who }))
        ;({ rev } = await store.save('p5', { ...locked, text }, rev, { user: who }))
        ;({ rev } = await store.publish('p5', rev, who))
      }
    })
    it('covers whole documents', async () => {
      let { rev } = await store.save('l3', { _type: 'law', title: 'x' }, null, { user: boss })
      await expect(store.publish('l3', rev, ann)).rejects.toMatchObject({ ...refused, message: 'An admin has to publish this document' })
      ;({ rev } = await store.publish('l3', rev, boss))
      ;({ rev } = await store.save('l3', { _type: 'law', title: 'y' }, rev, { user: boss }))
      await expect(store.publish('l3', rev, ann)).rejects.toMatchObject(refused)
    })
  })

  it('makes no translation of a document that is closed, and gives the one that exists', async () => {
    await store.save('l4', { _type: 'law', title: 'x' }, null, { user: boss })
    await expect(store.translate('l4', 'nl', ann)).rejects.toMatchObject(refused)
    const tool = (assistantTools(all, ann) as any).start_translation
    expect(await tool.execute({ id: 'l4', language: 'nl' }, {})).toEqual({ error: 'You cannot change this document' })
    expect(await store.find('l4-nl')).toBeNull()
    await store.translate('l4', 'nl', boss)
    expect((await store.translate('l4', 'nl', ann)).id).toBe('l4-nl')
  })
  it('lets an editor translate what an admin filled in, and an admin publish it', async () => {
    const user = await all.auth.createUser({ email: 'eve@example.com', name: 'Eve', role: 'editor', password: 'correct horse' })
    await store.save('t', { _type: 'note', title: 'x', price: 9 }, null, { user: boss })
    const copy = await store.translate('t', 'nl', user)
    expect(copy.draft).toMatchObject({ price: 9, language: 'nl' })
    expect((await store.versions(copy.id))[0].user).toEqual({ id: user.id, name: 'Eve' })
    const { rev } = await store.save(copy.id, { ...copy.draft, title: 'y' }, copy.rev, { user })
    await expect(store.publish(copy.id, rev, user)).rejects.toMatchObject({ ...refused, message: 'An admin has to publish this, because "Price" was changed' })
    await store.publish(copy.id, rev, boss)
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
    expect((await init(usual)).changed).toEqual(['next.config.ts'])
    expect(readFileSync(join(usual, 'next.config.ts'), 'utf8')).toContain('export default withIku(nextConfig)')
    expect(await init(usual)).toMatchObject({ written: [] })
    expect((await init(project())).written).toContain('next.config.ts')
    expect((await init(project(['next.config.js', 'module.exports = {}']))).advice[0]).toContain('withIku')
    const [first, own] = await withIku({ headers: async () => [{ source: '/x', headers: [] }] }).headers!()
    expect(first.headers).toContainEqual(expect.objectContaining({ value: expect.stringContaining("frame-ancestors 'self'") }))
    expect(own.source).toBe('/x')
  })
})
