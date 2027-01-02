import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { MockLanguageModelV3 } from 'ai/test'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it } from 'vitest'
import { applyContent } from '@/cli/content/apply'
import { folderModel } from '@/cli/content-model'
import { defineConfig } from '@/core/config'
import { readEnv } from '@/core/env'
import type { NamedDefinition } from '@/index'
import { createHandlers } from '@/next/handlers'
import { forms } from '@/plugins/forms'
import { chat, instructions } from '@/server/assistant'
import { assistantTools } from '@/server/tools'
import { type Cms, createCms } from '@/server/cms'
import { mcp } from '@/server/mcp'
import { replyForPublishing } from '@/studio/chat'
import { tempDir, testDb } from './helpers'

const SECRET = 'boss-xyzzy@example.com'
const secret: any = { name: 'secret', type: 'string', title: 'Secret note', private: true, validation: (rule: any) => rule.custom((v: unknown) => (v ? `Not allowed: ${v}` : 'Fill in the secret')) }
const types: NamedDefinition[] = [
  { name: 'deal', type: 'document', fields: [
    { name: 'name', type: 'string', validation: (rule) => rule.custom((_, { document }) => (document?.secret ? `Same as ${document.secret}` : true)) }, secret,
    { name: 'other', type: 'reference', to: { type: 'deal' }, weak: true },
  ], preview: { select: { title: 'name', subtitle: 'secret' } } },
  // Without a preview, its only text would be the title.
  { name: 'note', type: 'document', fields: [{ ...secret, validation: undefined }, { name: 'about', type: 'reference', to: { type: 'deal' } }, { name: 'via', type: 'reference', to: { type: 'page' }, private: true }] },
  { name: 'page', type: 'document', fields: [{ name: 'deal', type: 'reference', to: { type: 'deal' } }], preview: { select: { title: 'deal.secret' } } },
]
const config = (hide = true) => defineConfig({
  title: 'Test', plugins: [forms()], twoFactor: false, translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['form', 'deal'] },
  types: hide ? types : types.map((t: any) => ({ ...t, fields: t.fields.map((f: any) => ({ ...f, private: false })) })),
})
const user = { id: 'u1', name: 'Ada', email: 'ada@example.com', role: 'editor' as const }

let cms: Cms
/** As the assistant, and the same over MCP: both have to agree. */
const use = async (name: string, input: object): Promise<any> => (assistantTools(cms, user) as any)[name].execute(input, { toolCallId: 'x', messages: [] })
const overMcp = async (name: string, input: object) => JSON.stringify((await mcp(cms, user, { message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } }, header: () => null, origin: 'https://example.com' })).body)
const draftOf = async (id: string) => (await cms.content.get(id)).draft
const form = { _type: 'form', title: 'Contact', language: 'en', button: 'Send', success: 'Thanks', recipients: [SECRET], questions: [{ _type: 'question', _key: 'a', label: 'Name', type: 'name' }] }

beforeEach(async () => {
  cms = await createCms(config(), { db: await testDb(), env: readEnv({ LOG_LEVEL: 'silent' }) })
  await cms.content.save('form', form, null)
  await cms.content.save('deal', { _type: 'deal', language: 'en', name: 'Deal', secret: SECRET }, null)
  await cms.content.save('note', { _type: 'note', secret: SECRET, about: { _type: 'reference', _ref: 'deal' }, via: { _type: 'reference', _ref: 'page' } }, null)
  await cms.content.save('page', { _type: 'page', deal: { _type: 'reference', _ref: 'deal' } }, null)
})

describe('private fields, for the assistant and MCP', () => {
  it.each([
    ['get_document', { id: 'form' }], ['get_document', { id: 'deal' }], ['get_document', { id: 'note' }], ['get_document', { id: 'page' }],
    ['find_documents', {}], ['find_documents', { type: 'deal' }], ['find_documents', { search: 'xyzzy' }],
    ['query_content', { query: '*[]{..., "all": @, secret, recipients, "ref": about->secret, "r": deal->{...}}' }],
    ['start_translation', { id: 'form', language: 'nl' }], ['start_translation', { id: 'deal', language: 'nl' }],
  ])('%s does not show them: %j', async (name, input) => {
    const result = await use(name, input)
    expect(result).not.toHaveProperty('error')
    expect(JSON.stringify(result)).not.toContain('xyzzy')
    expect(await overMcp(name, input)).not.toContain('xyzzy')
  })

  it('are not in what a change gives back, also not when it has problems', async () => {
    const { rev } = await cms.content.get('deal')
    const changed = await use('update_draft', { id: 'deal', rev, fields: { name: 'New' } })
    expect(changed).toMatchObject({ title: 'New', problems: [] })
    expect(JSON.stringify(changed)).not.toContain('xyzzy')
    expect(JSON.stringify(await use('update_draft', { id: 'deal', rev: 'old', fields: { name: 'x' } }))).not.toContain('xyzzy')
    // Nor whether there is something in it.
    expect((await use('create_draft', { type: 'deal', fields: { name: 'x' } })).problems).toEqual([])
  })

  it('cannot be found by asking about them', async () => {
    for (const query of [`count(*[recipients[0] match "boss*"])`, `count(*[secret == "${SECRET}"])`, `count(*[defined(secret)])`, 'count(*[about->secret != null])', 'count(*[references("page")])', 'count(*[defined(via->_id)])']) expect(await use('query_content', { query }), query).toEqual({ result: 0 })
    expect(await use('find_documents', { search: 'boss' })).toMatchObject({ total: 0 })
  })

  it('cannot be searched either when a field was made private later', async () => {
    const db = await testDb(), env = readEnv({ LOG_LEVEL: 'silent' })
    cms = await createCms(config(false), { db, env })
    await cms.content.save('deal', { _type: 'deal', name: 'Deal', secret: SECRET }, null)
    expect(await use('find_documents', { search: 'xyzzy' })).toMatchObject({ total: 1 })
    cms = await createCms(config(), { db, env })
    expect(await use('find_documents', { search: 'xyzzy' })).toMatchObject({ total: 0 })
    expect(await use('find_documents', { search: 'Deal' })).toMatchObject({ total: 1 })
  })

  it('cannot be set, changed or cleared, and the error does not tell what is in them', async () => {
    const { rev } = await cms.content.get('form')
    for (const recipients of [['thief@example.com'], [SECRET], [], null]) {
      const errors = [await use('update_draft', { id: 'form', rev, fields: { title: 'x', recipients } }), await use('create_draft', { type: 'form', fields: { recipients } })]
      for (const { error } of errors) expect(error).toBe('"recipients" is private. Only an editor can see or change it, in the studio under "Email messages to".')
      expect(await overMcp('update_draft', { id: 'form', rev, fields: { recipients } })).toContain('Only an editor')
    }
    expect(await cms.content.get('form')).toMatchObject({ rev, draft: form })
    expect((await cms.content.list({ type: 'form', perspective: 'draft' })).total).toBe(1)
    expect((await use('update_draft', { id: 'form', rev, fields: { nope: 1 } })).error).not.toContain('recipients')
  })

  it('stay exactly as they are when the rest changes, also all of it', async () => {
    const { rev } = await cms.content.get('form')
    const read = await use('get_document', { id: 'form' })
    const { _type, language, ...fields } = read.content
    expect(await use('update_draft', { id: 'form', rev, fields: { ...fields, title: 'New', keepDays: null } })).toMatchObject({ title: 'New' })
    expect(await draftOf('form')).toEqual({ ...form, title: 'New' })
  })

  it('go along in a translation without being shown', async () => {
    const made = await use('start_translation', { id: 'form', language: 'nl' })
    expect(made.content).toMatchObject({ title: 'Contact', language: 'nl' })
    expect(made.content).not.toHaveProperty('recipients')
    expect((await draftOf(made.id)).recipients).toEqual([SECRET])
    // The one that exists by now.
    expect(JSON.stringify(await use('start_translation', { id: 'form', language: 'nl' }))).not.toContain('xyzzy')
  })

  it('are empty in a new form, and Claude knows whom to tell', async () => {
    const made = await use('create_draft', { type: 'form', fields: { title: 'RSVP' } })
    expect(made).toMatchObject({ title: 'RSVP', problems: [], onlyEditors: 'Only an editor can fill in "Email messages to", in the studio. Tell them.' })
    expect(await draftOf(made.id)).not.toHaveProperty('recipients')
    for (const text of [instructions(cms), await overMcp('get_content_model', {})]) expect(text).toMatch(/recipients \(private: only an editor can see or change this, in the studio under \\?"Email messages to\\?"\)/)
    expect(await use('create_draft', { type: 'page', fields: {} })).not.toHaveProperty('onlyEditors')
  })

  it('are not in what goes to Claude with an open document', async () => {
    const model = new MockLanguageModelV3({ doStream: async () => { throw new Error('stop') } })
    await (await chat(cms, user, [{ id: '1', role: 'user', metadata: { page: '/contact', document: { id: 'form', type: 'form', title: SECRET }, about: SECRET }, parts: [{ type: 'text', text: 'Shorter' }] }], { model })).text()
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain('/contact')
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).not.toContain('xyzzy')
  })

  it('are not in what the publish button tells Claude', async () => {
    const { schema } = cms.config
    const failure = await cms.content.publish('deal', (await cms.content.get('deal')).rev, user).catch((e) => e)
    expect(JSON.stringify(failure.details)).toContain('xyzzy')
    expect(JSON.stringify(replyForPublishing(schema.getDocument('deal'), failure))).not.toContain('xyzzy')
    // Other types still tell what is wrong.
    const other = { message: 'Fix the errors', details: { markers: [{ path: ['deal'], message: 'Required' }] } } as any
    expect(replyForPublishing(schema.getDocument('page'), other)).toEqual({ done: false, error: 'Fix the errors', problems: ['deal: Required'] })
    // The documents that use this one come with their titles.
    expect(JSON.stringify(replyForPublishing(schema.getDocument('page'), { code: 'referenced', message: `used by "${SECRET}"` } as any))).not.toContain('xyzzy')
  })
})

describe('references in private fields', () => {
  const to = (id: string, more: object = {}) => ({ _type: 'reference', _ref: id, ...more })
  const linked: NamedDefinition[] = [
    { name: 'target', type: 'document', fields: [{ name: 'title', type: 'string' }] },
    // The same name is private in one type and open in the other.
    { name: 'closed', type: 'document', fields: [
      { name: 'title', type: 'string' }, { name: 'open', type: 'reference', to: { type: 'target' } }, { name: 'openly', type: 'reference', to: { type: 'target' } },
      { name: 'via', type: 'reference', to: { type: 'target' }, private: true }, { name: 'photo', type: 'image', private: true },
      { name: 'box', type: 'object', private: true, fields: [{ name: 'inner', type: 'reference', to: { type: 'target' } }] },
      { name: 'list', type: 'array', private: true, of: [{ type: 'reference', to: { type: 'target' } }, { name: 'row', type: 'object', fields: [{ name: 'deep', type: 'reference', to: { type: 'target' } }] }] },
    ] },
    { name: 'plain', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'via', type: 'reference', to: { type: 'target' } }] },
  ]
  const withTypes = (types: NamedDefinition[]) => defineConfig({ title: 'Test', twoFactor: false, types })
  const put = async (id: string, draft: Record<string, unknown>) => cms.content.publish(id, (await cms.content.save(id, draft, null)).rev)
  const visit = async (type: string, query: string) => {
    const response = await createHandlers(async () => cms).GET(new NextRequest(`http://localhost/api/cms/content/${type}?${query}`), { params: Promise.resolve({ path: ['content', type] }) })
    const { items, total } = await response.json()
    return { ids: items.map((i: any) => i._id).sort(), total }
  }

  beforeEach(async () => {
    cms = await createCms(withTypes(linked), { db: await testDb(), env: readEnv({ LOG_LEVEL: 'silent', MEDIA_DIR: tempDir() }) })
    await put('t', { _type: 'target', title: 'T' })
  })

  it('do not show in the public API or in queries of the site, however deep they are', async () => {
    await cms.media.importAsset({ id: 'image-a', filename: 'a.png', mimeType: 'image/png', meta: {}, size: 1, open: async () => Readable.from([Buffer.from('x')]) })
    await put('a', { _type: 'closed', via: to('t') })
    await put('b', { _type: 'closed', box: { inner: to('t') } })
    await put('c', { _type: 'closed', list: [to('t', { _key: 'k' })] })
    await put('d', { _type: 'closed', list: [{ _type: 'row', _key: 'k.[', deep: to('t') }] })
    await put('e', { _type: 'closed', photo: { _type: 'image', asset: to('image-a') } })
    await put('both', { _type: 'closed', via: to('t'), open: to('t') })
    await put('openly', { _type: 'closed', openly: to('t') })
    await put('plain', { _type: 'plain', via: to('t') })

    expect(await visit('closed', 'references=t')).toEqual({ ids: ['both', 'openly'], total: 2 })
    expect(await visit('closed', 'references=t&limit=1&offset=1&order=_id')).toEqual({ ids: ['openly'], total: 2 })
    expect(await visit('closed', 'references=image-a')).toEqual({ ids: [], total: 0 })
    expect(await visit('plain', 'references=t')).toEqual({ ids: ['plain'], total: 1 })
    for (const perspective of ['draft', 'published'] as const) {
      const { items, total } = await cms.content.query({ references: 't', perspective, order: [{ field: '_id' }] })
      expect([items.map((i) => i._id), total]).toEqual([['both', 'openly', 'plain'], 3])
    }
    expect(await cms.groq('*[references("t")]._id')).toEqual(['both', 'openly', 'plain'])
    expect(await use('query_content', { query: '*[references("t")]._id' })).toEqual({ result: ['both', 'openly', 'plain'] })

    // Editors see all of them, and they still protect the document.
    expect((await cms.content.list({ references: 't', perspective: 'draft' })).total).toBe(7)
    expect((await cms.content.backlinks('t')).map((b) => b.sourceId).sort()).toEqual(['a', 'b', 'both', 'c', 'd', 'openly', 'plain'])
    for (const id of ['both', 'openly', 'plain', 'b', 'c', 'd']) await cms.content.remove(id)
    await expect(cms.content.remove('t')).rejects.toThrow('used by "a"')
  })

  it('do not show either when a field was made private later', async () => {
    const { db } = cms
    cms = await createCms(withTypes(linked.map((t: any) => ({ ...t, fields: t.fields.map((f: any) => ({ ...f, private: false })) }))), { db, env: readEnv({ LOG_LEVEL: 'silent' }) })
    await put('a', { _type: 'closed', via: to('t') })
    expect(await visit('closed', 'references=t')).toEqual({ ids: ['a'], total: 1 })
    cms = await createCms(withTypes(linked), { db, env: readEnv({ LOG_LEVEL: 'silent' }) })
    expect(await visit('closed', 'references=t')).toEqual({ ids: [], total: 0 })
  })
})

describe('private fields, for people', () => {
  it('can be changed by an editor, and from a file', async () => {
    const { rev } = await cms.content.get('form')
    await cms.content.save('form', { ...form, recipients: ['new@example.com'] }, rev, { user })
    expect((await draftOf('form')).recipients).toEqual(['new@example.com'])
    const folder = join(tempDir(), 'content')
    mkdirSync(folder)
    writeFileSync(join(folder, 'f.json'), JSON.stringify({ ...form, _id: 'rsvp', recipients: [SECRET] }))
    expect((await applyContent(cms, folder, {})).errors).toEqual([])
    expect((await draftOf('rsvp')).recipients).toEqual([SECRET])
    expect(folderModel(cms.config)).toContain('- recipients: list of (email)')
  })
})
