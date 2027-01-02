import { beforeEach, describe, expect, it } from 'vitest'
import { defineConfig, pathFor } from '@/core/config'
import type { Db } from '@/core/db'
import { type Cms, createCms } from '@/server/cms'
import { languageName } from '@/core/translations'
import { testDb } from './helpers'

const slug = (current: string) => ({ _type: 'slug', current })
const types = [
  { name: 'page', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'slug', type: 'slug' }, { name: 'related', type: 'array', of: [{ type: 'reference', to: [{ type: 'page' }, { type: 'person' }] }] }] },
  { name: 'person', type: 'document', fields: [{ name: 'name', type: 'string' }] },
] as any
const languages = [{ id: 'nl', title: 'Nederlands' }, { id: 'en', title: 'English' }, { id: 'pt-BR', title: 'Português' }]
const config = defineConfig({ title: 'T', types, routes: { page: '' }, translations: { languages, types: ['page'] } })

let db: Db
let cms: Cms
beforeEach(async () => { db = await testDb(); cms = await createCms(config, { db }) })
const page = async (id: string, more: object = {}) => {
  const { rev } = await cms.content.save(id, { _type: 'page', title: id, slug: slug(id), ...more }, null)
  return cms.content.publish(id, rev)
}
const ref = (id: string, key = id) => ({ _type: 'reference', _key: key, _ref: id })

describe('translations', () => {
  it('links versions without touching the original', async () => {
    const original = await page('home')
    expect(original.draft.language).toBe('nl')
    const english = await cms.content.translate('home', 'en')
    expect(english).toMatchObject({ id: 'home-en', status: 'draft', draft: { title: 'home', language: 'en', translationGroup: 'home' } })
    expect((await cms.content.get('home')).rev).toBe(original.rev)
    // From any version, and twice gives the same one.
    const portuguese = await cms.content.translate('home-en', 'pt-BR')
    expect((await cms.content.translate('home', 'pt-BR')).id).toBe(portuguese.id)
    for (const id of ['home', 'home-en', portuguese.id]) expect((await cms.content.translationsOf(id)).map((r) => r.draft.language)).toEqual(['nl', 'en', 'pt-BR'])
    expect(await cms.content.translationsOf('home', 'published')).toHaveLength(1)
    expect(await cms.content.translationsOf('nope')).toEqual([])
  })
  it('keeps two people from making the same translation twice', async () => {
    await page('home')
    const made = await Promise.all([cms.content.translate('home', 'en'), cms.content.translate('home', 'en')])
    expect(made.map((r) => r.id)).toEqual(['home-en', 'home-en'])
  })
  it('makes a shorter id when it would get too long', async () => {
    // One letter more than fits with "-en" behind it, and the same for most of it.
    const [long, other, hidden] = ['a', 'b', '.x'].map((end) => 'p'.repeat(126 - end.length) + end)
    for (const id of [long, other, hidden]) await cms.content.save(id, { _type: 'page', title: id }, null)
    const made = await Promise.all([long, long, other, hidden].map((id) => cms.content.translate(id, 'en')))
    const ids = made.map((r) => r.id)
    expect(ids[1]).toBe(ids[0])
    expect(new Set(ids).size).toBe(3)
    for (const id of ids) { expect(id.length).toBeLessThanOrEqual(128); expect(id).toMatch(/-en$/) }
    expect(made[0].draft.translationGroup).toBe(long)
    expect((await cms.content.translationsOf(long)).map((r) => r.id)).toEqual([long, ids[0]])
    // A dot keeps a document away from visitors, so a translation needs one too.
    expect(ids.map((id) => id.includes('.'))).toEqual([false, false, false, true])
    // What fits stays as it is.
    const fits = 'q'.repeat(125)
    await cms.content.save(fits, { _type: 'page', title: 'x' }, null)
    expect((await cms.content.translate(fits, 'en')).id).toBe(`${fits}-en`)
  })
  it('keeps the others linked when the original is deleted', async () => {
    await page('home')
    await cms.content.translate('home', 'en')
    await cms.content.translate('home', 'pt-BR')
    await cms.content.remove('home')
    expect((await cms.content.translationsOf('home-en')).map((r) => r.draft.language)).toEqual(['en', 'pt-BR'])
    expect((await cms.content.translate('home-en', 'nl')).draft).toMatchObject({ language: 'nl', translationGroup: 'home' })
  })
  it('moves references to versions that exist in that language', async () => {
    await page('about'); await cms.content.translate('about', 'en'); await page('contact')
    await cms.content.publish('ada', (await cms.content.save('ada', { _type: 'person', name: 'Ada' }, null)).rev)
    await page('home', { related: [ref('about'), ref('contact'), ref('ada')] })
    expect((await cms.content.translate('home', 'en')).draft.related.map((r: any) => r._ref)).toEqual(['about-en', 'contact', 'ada'])
    expect((await cms.content.get('ada')).draft.language).toBeUndefined()
  })
  it('allows the same slug once per language', async () => {
    await page('home')
    const english = await cms.content.translate('home', 'en')
    await cms.content.publish('home-en', english.rev)
    const { rev } = await cms.content.save('other', { _type: 'page', title: 'x', slug: slug('home'), language: 'en' }, null)
    await expect(cms.content.publish('other', rev)).rejects.toThrow('already uses the slug')
  })
  it('lists one language, along with types that have none', async () => {
    await page('home'); await cms.content.translate('home', 'en')
    await cms.content.save('ada', { _type: 'person', name: 'Ada' }, null)
    const ids = async (language: string) => (await cms.content.list({ perspective: 'draft', language, order: [{ field: '_id' }] })).items.map((r) => r.id)
    expect(await ids('nl')).toEqual(['ada', 'home'])
    expect(await ids('en')).toEqual(['ada', 'home-en'])
  })
  it('refuses unknown languages and types', async () => {
    await page('home')
    await cms.content.save('ada', { _type: 'person', name: 'Ada' }, null)
    await expect(cms.content.translate('home', 'fr')).rejects.toThrow('not one of the languages')
    await expect(cms.content.translate('ada', 'en')).rejects.toThrow('no translations')
    const bad = (translations: any) => () => defineConfig({ title: 'T', types, translations })
    expect(bad({ languages, types: ['nope'] })).toThrow('not a document type')
    expect(bad({ languages: [{ id: 'Dutch language', title: 'x' }], types: [] })).toThrow('not a language code')
    expect(bad({ languages, types: [], defaultLanguage: 'fr' })).toThrow('not in the list')
  })
  it('gives older content the default language, without marking it as changed', async () => {
    const plain = await createCms(defineConfig({ title: 'T', types }), { db: await testDb() })
    for (const [id, type] of [['old', 'page'], ['ada', 'person']]) await plain.content.publish(id, (await plain.content.save(id, { _type: type, title: 'é "x"', slug: slug('old') }, null)).rev)
    const before = await plain.content.get('old')
    const { content } = await createCms(config, { db: plain.db })
    expect(await content.get('old')).toEqual({ ...before, draft: { ...before.draft, language: 'nl' }, published: { ...before.published, language: 'nl' } })
    expect((await content.get('ada')).draft.language).toBeUndefined()
  })
  it('puts other languages in the address', () => {
    const at = (language: string, current: string) => pathFor(config, { _type: 'page', language, slug: slug(current) })
    expect([at('nl', 'home'), at('nl', 'over'), at('en', 'home'), at('en', 'about')]).toEqual(['/', '/over', '/en', '/en/about'])
  })
})

describe('the name of a language in an English sentence', () => {
  const name = (id: string) => languageName({ id, title: 'Own title' })
  it('comes from its code, with the region', () => {
    expect(['nl', 'en-GB', 'pt-BR', 'zh-Hans'].map(name)).toEqual(['Dutch', 'British English', 'Brazilian Portuguese', 'Simplified Chinese'])
  })
  it('is the title of the site when the code means nothing', () => {
    expect(['xx', 'nl-XX', 'abc-def-ghi'].map(name)).toEqual(['Own title', 'Own title', 'Own title'])
  })
})
