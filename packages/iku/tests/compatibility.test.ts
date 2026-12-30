import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineConfig, pathFor } from '@/core/config'
import { type ContentStore, createContentStore } from '@/core/content-store'
import { type Db, openDb } from '@/core/db'
import { migrate } from '@/core/migrate'
import { compileSchema, memberOf, validateDocument } from '@/core/schema'
import { matchPath } from '@/next/handlers'

const check = async (field: any, value: unknown) => {
  const schema = compileSchema([{ name: 'thing', type: 'document', fields: [{ name: 'f', ...field }] }])
  return (await validateDocument(schema, { _type: 'thing', f: value })).markers.map((m) => `${m.level} ${m.path.join('.')}: ${m.message}`)
}
const rule = (validation: (r: any) => unknown, type = 'string') => ({ type, validation })

describe('schemas written for Sanity', () => {
  it('accepts names and shapes that Sanity allows', () => {
    expect(() => compileSchema([
      { name: 'my-page.v2', type: 'document', fields: [{ name: 'type', type: 'string' }, { name: '_note', type: 'string' }, { name: 'place', type: 'geopoint' }] },
      { name: 'other', type: 'document', fields: [{ name: 'rows', type: 'array', of: [{ type: 'object', fields: [{ name: 'a', type: 'string' }] }] }, { name: 'mixed', type: 'array', of: [{ type: 'string' }, { type: 'number' }] }] },
    ] as any)).not.toThrow()
  })

  it('finds the member an item belongs to', () => {
    const { fields } = compileSchema([{ name: 't', type: 'document', fields: [
      { name: 'rows', type: 'array', of: [{ type: 'object', fields: [{ name: 'a', type: 'string' }] }] }, { name: 'mixed', type: 'array', of: [{ type: 'string' }, { type: 'number' }] },
    ] }] as any).getDocument('t')!
    expect(memberOf(fields[0].type, { _key: 'x', a: '1' })?.kind).toBe('object')
    expect(memberOf(fields[1].type, 3)?.kind).toBe('number')
    expect(memberOf(fields[1].type, true)).toBeUndefined()
  })

  it('supports the remaining rules', async () => {
    expect(await check(rule((r) => r.email()), 'nope')).toEqual(['error f: Enter a valid email address'])
    expect(await check(rule((r) => r.uppercase()), 'Ab')).toEqual(['error f: Must be all uppercase'])
    expect(await check(rule((r) => r.precision(2), 'number'), 1.234)).toEqual(['error f: Must have at most 2 decimals'])
    expect(await check(rule((r) => r.either([r.lowercase(), r.max(2)])), 'ABC')).toHaveLength(1)
    expect(await check(rule((r) => r.either([r.lowercase(), r.max(3)])), 'ABC')).toEqual([])
    expect(await check(rule((r) => r.all([r.lowercase(), r.max(2)])), 'ab')).toEqual([])
    expect(await check(rule((r) => r.regex(/\d/, { invert: true, name: 'digits' })), 'a1')).toEqual(['error f: Must not match digits'])
    expect(await check(rule((r) => [r.required(), r.max(2).info('Long')]), 'abc')).toEqual(['info f: Long'])
  })

  it('takes levels from custom rules, and nothing as fine', async () => {
    expect(await check(rule((r) => r.custom(() => ({ message: 'Hm', level: 'warning' }))), 'x')).toEqual(['warning f: Hm'])
    expect(await check(rule((r) => r.custom(() => undefined)), 'x')).toEqual([])
  })

  it('lets uri() replace the default check of url fields', async () => {
    expect(await check({ type: 'url' }, 'tel:123')).toHaveLength(1)
    expect(await check(rule((r) => r.uri({ scheme: ['tel'] }), 'url'), 'tel:123')).toEqual([])
    expect(await check(rule((r) => r.uri({ allowRelative: true }), 'url'), '/about')).toEqual([])
    expect(await check(rule((r) => r.uri({ allowRelative: true }), 'url'), '//evil.example')).toHaveLength(1)
    expect(await check(rule((r) => r.uri(), 'url'), 'javascript:alert(1)')).toHaveLength(1)
  })

  it('checks coordinates', async () => {
    expect(await check({ type: 'geopoint' }, { _type: 'geopoint', lat: 51.5, lng: 5 })).toEqual([])
    expect(await check({ type: 'geopoint' }, { _type: 'geopoint', lat: 95, lng: 5 })).toHaveLength(1)
  })
})

describe('slugs', () => {
  let db: Db, store: ContentStore
  const field = (unique?: false | string) => ({ name: 'slug', type: 'slug', options: { unique } })
  const schema = compileSchema([
    { name: 'a', type: 'document', fields: [field()] }, { name: 'free', type: 'document', fields: [field(false)] },
    { name: 'perLanguage', type: 'document', fields: [field('language'), { name: 'language', type: 'string' }] },
  ] as any)
  beforeEach(async () => { db = openDb(':memory:'); await migrate(db); store = createContentStore({ db, schema }) })
  afterEach(() => db.close())
  const publish = async (id: string, _type: string, extra = {}) => store.publish(id, (await store.save(id, { _type, slug: { _type: 'slug', current: 'x' }, ...extra }, null)).rev)

  it('are unique per type, per language, or not at all', async () => {
    await publish('a1', 'a')
    await expect(publish('a2', 'a')).rejects.toMatchObject({ code: 'validation_failed' })
    await publish('f1', 'free'); await publish('f2', 'free')
    await publish('l1', 'perLanguage', { language: 'nl' }); await publish('l2', 'perLanguage', { language: 'en' })
    await expect(publish('l3', 'perLanguage', { language: 'en' })).rejects.toMatchObject({ code: 'validation_failed' })
  })

  it('cannot be claimed twice at the same moment', async () => {
    const saved = await Promise.all(['r1', 'r2', 'r3'].map((id) => store.save(id, { _type: 'a', slug: { _type: 'slug', current: 'race' } }, null).then((r) => [id, r.rev] as const)))
    const results = await Promise.allSettled(saved.map(([id, rev]) => store.publish(id, rev)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })

  it('refuses ids that Sanity uses for drafts', async () => {
    await expect(store.save('drafts.x', { _type: 'a' }, null)).rejects.toThrow()
    await expect(store.save('some.path', { _type: 'a' }, null)).resolves.toBeTruthy()
  })

  it('give a document its path, as object or text', () => {
    const { routes } = defineConfig({ title: '', types: [{ name: 'a', type: 'document', fields: [{ name: 'slug', type: 'slug' }] }], routes: { a: 'blog' } })
    expect(pathFor(routes, { _type: 'a', slug: { _type: 'slug', current: 'one' } })).toBe('/blog/one')
    expect(pathFor(routes, { _type: 'a', slug: 'one' })).toBe('/blog/one')
  })
})

it('matches API paths', () => {
  expect(matchPath('documents/*', ['documents', 'a'])).toEqual(['a'])
  expect(matchPath('documents/*', ['documents', 'a', 'b'])).toBeNull()
  expect(matchPath('media/file/**', ['media', 'file', '2024', '01', 'x.png'])).toEqual(['2024/01/x.png'])
  expect(matchPath('media/file/**', ['media', 'file'])).toBeNull()
})
