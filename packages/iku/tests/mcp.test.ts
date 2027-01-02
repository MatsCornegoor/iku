import { NextRequest } from 'next/server'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { Session } from '@/core/auth'
import { defineConfig } from '@/core/config'
import { readEnv } from '@/core/env'
import { createHandlers } from '@/next/handlers'
import { SESSION_COOKIE } from '@/next/http'
import { instructions } from '@/server/assistant'
import { assistantTools } from '@/server/tools'
import { type Cms, createCms } from '@/server/cms'
import { testDb } from './helpers'

vi.mock('next/headers', () => ({ draftMode: async () => ({ enable() {}, disable() {} }), cookies: async () => ({ set() {} }) }))

const types = [
  { name: 'post', type: 'document', fields: [{ name: 'title', type: 'string', validation: (r: any) => r.required() }, { name: 'signup', type: 'reference', to: [{ type: 'signup' }] }] },
  { name: 'signup', type: 'document', ai: false, publicApi: false, fields: [{ name: 'phone', type: 'string' }] },
]
let cms: Cms
let session: string
let key: string
let userId: string
beforeAll(async () => {
  cms = await createCms(defineConfig({ title: 'Test site', types: types as any }), { db: await testDb(), env: readEnv({ LOG_LEVEL: 'silent' }) })
  userId = (await cms.auth.createUser({ email: 'ann@example.com', name: 'Ann', role: 'editor', password: 'correct horse' })).id
  session = (await cms.auth.login('ann@example.com', 'correct horse') as Session).token
  key = (await cms.auth.createKey(userId, { name: 'Laptop' })).key
  await cms.content.save('s1', { _type: 'signup', phone: '0612345678' }, null)
  await cms.content.save('p1', { _type: 'post', title: 'One', signup: { _type: 'reference', _ref: 's1' } }, null)
}, 60_000)

const handlers = createHandlers(async () => cms)
const request = async (method: 'GET' | 'POST' | 'DELETE', path: string, headers: Record<string, string>, body?: unknown) => {
  const r = new NextRequest(`http://localhost/api/cms/${path}`, { method, headers: { host: 'example.com', 'x-forwarded-proto': 'https', ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) })
  const response = await handlers[method](r, { params: Promise.resolve({ path: path.split('/') }) })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : undefined }
}
const send = (method: string, params: object = {}, headers: Record<string, string> = {}, id: number | undefined = 1) =>
  request('POST', 'mcp', { authorization: `Bearer ${key}`, ...headers }, { jsonrpc: '2.0', ...(id !== undefined && { id }), method, params })
const call = async (name: string, args: object = {}) => {
  const { result } = (await send('tools/call', { name, arguments: args })).body
  return result.isError ? { error: result.content[0].text } : name === 'get_content_model' ? result.content[0].text : JSON.parse(result.content[0].text)
}

describe('keys', () => {
  it('open MCP and nothing else', async () => {
    const mcp = (headers: Record<string, string>) => request('POST', 'mcp', headers, { jsonrpc: '2.0', id: 1, method: 'ping' }).then((r) => r.status)
    expect(await mcp({ authorization: `Bearer ${key}` })).toBe(200)
    for (const headers of [{}, { authorization: 'Bearer iku_wrong' }, { authorization: `Bearer ${session}` }, { cookie: `${SESSION_COOKIE}=${session}` }]) expect(await mcp(headers as any)).toBe(401)
    expect(await mcp({ authorization: `Bearer ${key}`, origin: 'https://evil.example' })).toBe(403)
    for (const headers of [{ authorization: `Bearer ${key}` }, { cookie: `${SESSION_COOKIE}=${key}` }]) expect((await request('GET', 'documents', headers as any)).status).toBe(401)
    expect((await request('GET', 'mcp', { authorization: `Bearer ${key}` })).status).toBe(405)
    expect((await request('POST', 'batch', { cookie: `${SESSION_COOKIE}=${session}` }, [{ method: 'POST', path: '/mcp', body: {} }])).status).toBe(400)
  })

  it('are only shown when made, and only to their owner', async () => {
    const cookie = { cookie: `${SESSION_COOKIE}=${session}` }
    const made = (await request('POST', 'keys', cookie, { name: 'Other' })).body
    const list = await request('GET', 'keys', cookie)
    expect(list.body.items.map((k: any) => k.name)).toEqual(expect.arrayContaining(['Laptop', 'Other']))
    expect(JSON.stringify(list.body)).not.toContain(made.key)
    expect(JSON.stringify((await cms.db.execute('SELECT * FROM access_keys')).rows)).not.toContain(made.key)
    const bob = await cms.auth.createUser({ email: 'bob@example.com', name: 'Bob', role: 'admin', password: 'correct horse' })
    expect(await cms.auth.listKeys(bob.id)).toEqual([])
    await expect(cms.auth.removeKey(bob.id, made.id)).rejects.toThrow('not found')
    expect((await request('DELETE', `keys/${made.id}`, cookie)).status).toBe(200)
    expect(await cms.auth.userForKey(made.key)).toBeNull()
    // A new password, or removing the account, ends all keys.
    const first = (await cms.auth.createKey(bob.id, { name: 'a' })).key
    await cms.auth.updateUser(bob.id, { password: 'another horse' })
    expect(await cms.auth.userForKey(first)).toBeNull()
  }, 60_000)
})

describe('MCP', () => {
  it('starts with older apps', async () => {
    const { body } = await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } })
    expect(body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'iku', title: 'Test site' } })
    expect((await send('initialize', { protocolVersion: '1999-01-01' })).body.result.protocolVersion).toBe('2025-11-25')
    expect(await request('POST', 'mcp', { authorization: `Bearer ${key}` }, { jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202, body: undefined })
    expect((await send('nope')).body.error.code).toBe(-32601)
  })

  it('answers apps of the newest version, which have no handshake', async () => {
    const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } }
    const headers = (method: string, name?: string) => ({ 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(name && { 'mcp-name': name }) })
    expect((await send('server/discover', meta, headers('server/discover'))).body.result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining(['2026-07-28']) })
    expect((await send('tools/list', meta, headers('tools/list'))).body.result).toMatchObject({ resultType: 'complete', ttlMs: expect.any(Number), cacheScope: 'private' })
    expect((await send('tools/call', { ...meta, name: 'get_document', arguments: { id: 'p1' } }, headers('tools/call', 'find_documents')))).toMatchObject({ status: 400, body: { error: { code: -32020 } } })
    expect(await send('nope', meta, headers('nope'))).toMatchObject({ status: 404, body: { error: { code: -32601 } } })
    expect(await send('tools/list', {}, { 'mcp-protocol-version': '1900-01-01' })).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: '1900-01-01' } } } })
  })

  it('makes drafts with a link to look at them, and cannot publish', async () => {
    const { tools } = (await send('tools/list')).body.result
    expect(tools.map((t: any) => t.name).sort()).toEqual(['create_draft', 'find_documents', 'find_files', 'get_content_model', 'get_document', 'query_content', 'update_draft'])
    for (const t of tools) expect(t.inputSchema.type).toBe('object')
    const made = await call('create_draft', { type: 'post', fields: { title: 'By key' } })
    expect(made).toMatchObject({ title: 'By key', status: 'never published', preview: `https://example.com/admin/open/${made.id}` })
    expect((await cms.content.get(made.id)).published).toBeNull()
    expect((await cms.content.versions(made.id))[0]).toMatchObject({ user: { name: 'Ann' } })
    expect(await call('create_draft', { type: 'nope', fields: {} })).toEqual({ error: expect.stringContaining('not valid') })
    expect((await send('tools/call', { name: 'publish_document', arguments: { id: made.id, type: 'post' } })).body.error.code).toBe(-32602)
    expect((await send('tools/call', { name: 'constructor' })).body.error.code).toBe(-32602)
  })

  it('keeps types with `ai: false` away', async () => {
    expect(await call('get_content_model')).not.toContain('phone')
    expect(instructions(cms)).not.toContain('phone')
    expect(await call('get_document', { id: 's1' })).toEqual({ error: 'Document not found' })
    expect(await call('update_draft', { id: 's1', rev: 'x', fields: { phone: '1' } })).toEqual({ error: 'Document not found' })
    expect(await call('find_documents', { search: '0612345678' })).toMatchObject({ total: 0 })
    for (const query of ['*[_type == "signup"]', '*[defined(phone)]', '*[_id == "s1"]']) expect(await call('query_content', { query })).toEqual({ result: [] })
    expect(await call('query_content', { query: '*[_id == "p1"][0]{ "phone": signup->phone, "n": count(*[_type == "signup"]) }' })).toEqual({ result: { phone: null, n: 0 } })
    const chat = assistantTools(cms, { id: userId, name: 'Ann', email: 'ann@example.com', role: 'admin' }) as any
    expect(await chat.get_document.execute({ id: 's1' }, {})).toHaveProperty('error')
    // Everything else still reads them.
    expect(await cms.groq('count(*[_type == "signup"])', {}, { perspective: 'draft' })).toBe(1)
  })
  // Last, because nothing is left of the minute after it.
  it('shares its time for GROQ with the studio', async () => {
    const real = performance.now.bind(performance)
    let later = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => real() + later)
    const groq = vi.spyOn(cms, 'groq').mockImplementationOnce(async () => { later = 20_000; return 1 })
    const inStudio = () => request('POST', 'groq', { cookie: `${SESSION_COOKIE}=${session}` }, { query: '1' }).then((r) => r.status)
    expect(await inStudio()).toBe(200)
    expect(await call('query_content', { query: '1' })).toEqual({ error: 'Your queries take too much time. Try again in a minute.' })
    expect(await inStudio()).toBe(429)
    expect((await request('POST', 'batch', { cookie: `${SESSION_COOKIE}=${session}` }, [{ method: 'GET', path: '/documents?groq=true' }])).body[0].status).toBe(429)
    // The rest still works.
    expect(await call('find_documents', { search: 'One' })).toMatchObject({ total: 1 })
    expect(groq).toHaveBeenCalledTimes(1)
    clock.mockRestore()
    groq.mockRestore()
  })
})
