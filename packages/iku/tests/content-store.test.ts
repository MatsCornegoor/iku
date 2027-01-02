import { beforeAll, describe, expect, it } from 'vitest'
import { type ContentStore, createContentStore } from '@/core/content-store'
import type { Db } from '@/core/db'
import { ensureIndexedFields, migrate } from '@/core/migrate'
import { compileQuery } from '@/core/query'
import { compileSchema } from '@/core/schema'

const schema = compileSchema([
  { name: 'post', type: 'document', fields: [
    { name: 'title', type: 'string', validation: (r) => r.required() }, { name: 'slug', type: 'slug' }, { name: 'rank', type: 'number' }, { name: 'featured', type: 'boolean' },
    { name: 'author', type: 'reference', to: { type: 'author' } }, { name: 'fan', type: 'reference', weak: true, to: { type: 'author' } },
    { name: 'tags', type: 'array', of: [{ type: 'string' }] }, { name: 'authors', type: 'array', of: [{ type: 'reference', to: { type: 'author' } }] },
    { name: 'image', type: 'image' },
  ] },
  { name: 'author', type: 'document', fields: [{ name: 'name', type: 'string' }] },
  { name: 'secret', type: 'document', publicApi: false, fields: [{ name: 'title', type: 'string' }] },
])
const { testDb } = await import('./helpers')
let db: Db
let store: ContentStore
let n = 0
const slug = (current: string) => ({ _type: 'slug', current })
const id = () => `doc-${++n}`
const create = (doc: Record<string, unknown>, key = id()) => store.save(key, doc, null)
const live = async (doc: Record<string, unknown>, key?: string) => { const d = await create(doc, key); return store.publish(d.id, d.rev) }

beforeAll(async () => {
  db = await testDb(['rank'])
  store = createContentStore({ db, schema, indexedFields: ['rank'] })
})

describe('drafts and publishing', () => {
  it('runs the full lifecycle', async () => {
    const a = await create({ _type: 'post', title: 'One', slug: slug('one') })
    expect(a).toMatchObject({ status: 'draft', hasChanges: false, published: null })
    const b = await store.publish(a.id, a.rev)
    expect(b).toMatchObject({ status: 'published', hasChanges: false })
    const c = await store.save(a.id, { _type: 'post', title: 'Two', slug: slug('two') }, b.rev)
    expect(c).toMatchObject({ hasChanges: true, published: { title: 'One' }, draft: { title: 'Two' } })
    const d = await store.discard(a.id, c.rev)
    expect(d).toMatchObject({ hasChanges: false, draft: { title: 'One' } })
    const e = await store.unpublish(a.id, d.rev)
    expect(e.status).toBe('draft')
    await store.remove(a.id)
    expect(await store.find(a.id)).toBeNull()
  })
  it('keeps the live slug working while the draft slug changes', async () => {
    const a = await live({ _type: 'post', title: 'S', slug: slug('live-slug') })
    await store.save(a.id, { ...a.draft, slug: slug('next-slug') }, a.rev)
    expect((await store.query({ type: 'post', filter: { slug: 'live-slug' } })).total).toBe(1)
    expect((await store.query({ type: 'post', filter: { slug: 'next-slug' } })).total).toBe(0)
  })
  it('rejects stale writes and lets exactly one of two concurrent writes win', async () => {
    const a = await create({ _type: 'post', title: 'A' })
    const results = await Promise.allSettled(['x', 'y'].map((title) => store.save(a.id, { _type: 'post', title, author: { _type: 'reference', _ref: `ref-${title}` } }, a.rev)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const winner = (await store.get(a.id)).draft
    const { rows } = await db.execute('SELECT target_id FROM doc_refs WHERE source_id = ?', [a.id])
    expect(rows.map((r) => r.target_id)).toEqual([winner.author._ref])
    await expect(store.save(a.id, { _type: 'post' }, a.rev)).rejects.toMatchObject({ code: 'rev_mismatch' })
    await expect(create({ _type: 'post' }, a.id)).rejects.toMatchObject({ code: 'rev_mismatch' })
  })
  it('blocks publishing invalid documents and duplicate slugs', async () => {
    const bad = await create({ _type: 'post' })
    await expect(store.publish(bad.id, bad.rev)).rejects.toMatchObject({ code: 'validation_failed', details: { markers: [{ path: ['title'] }] } })
    await live({ _type: 'post', title: 'D', slug: slug('dup') })
    const dup = await create({ _type: 'post', title: 'D', slug: slug('dup') })
    await expect(store.publish(dup.id, dup.rev)).rejects.toMatchObject({ code: 'validation_failed', details: { markers: [{ path: ['slug'] }] } })
  })
  it('rejects unknown types, type changes and bad ids', async () => {
    await expect(create({ _type: 'nope' })).rejects.toMatchObject({ status: 400 })
    await expect(create({ _type: 'post' }, '../x')).rejects.toMatchObject({ status: 400 })
    const a = await create({ _type: 'post' })
    await expect(store.save(a.id, { _type: 'author' }, a.rev)).rejects.toMatchObject({ status: 400 })
  })
})

describe('references', () => {
  const ref = (_ref: string, extra = {}) => ({ _type: 'reference', _ref, ...extra })
  it('requires live targets, then protects them', async () => {
    const author = await create({ _type: 'author', name: 'Ann' })
    const post = await create({ _type: 'post', title: 'P', author: ref(author.id) })
    await expect(store.publish(post.id, post.rev)).rejects.toMatchObject({ code: 'validation_failed' })
    const liveAuthor = await store.publish(author.id, author.rev)
    const livePost = await store.publish(post.id, post.rev)
    expect(await store.backlinks(author.id)).toMatchObject([{ sourceId: post.id, title: 'P', paths: ['author'], inPublished: true, weak: false }])
    await expect(store.remove(author.id)).rejects.toMatchObject({ code: 'referenced' })
    await expect(store.unpublish(author.id, liveAuthor.rev)).rejects.toMatchObject({ code: 'referenced' })
    // Removing it from the draft is not enough while the live version still uses it.
    const edited = await store.save(post.id, { _type: 'post', title: 'P' }, livePost.rev)
    await expect(store.remove(author.id)).rejects.toMatchObject({ code: 'referenced' })
    await store.publish(post.id, edited.rev)
    await store.remove(author.id)
  })
  it('lets weakly referenced documents be deleted', async () => {
    const author = await create({ _type: 'author', name: 'W' })
    await live({ _type: 'post', title: 'Weak', fan: ref(author.id, { _weak: true }) })
    await store.remove(author.id)
  })
  it('reports missing targets, wrong types and missing files', async () => {
    const other = await live({ _type: 'post', title: 'Not an author' })
    const post = await create({ _type: 'post', title: 'X', author: ref(other.id), authors: [ref('ghost', { _key: 'g' })], image: { _type: 'image', asset: ref('no-file') } })
    const markers = await store.validate(post.id, post.draft)
    expect(markers.map((m) => m.message)).toEqual(['Cannot reference a document of type "post" here', 'The referenced document no longer exists', 'This file no longer exists'])
  })
  it('expands references without leaking private or draft documents', async () => {
    const a = await live({ _type: 'author', name: 'Exp' })
    await live({ _type: 'post', title: 'Expand', slug: slug('expand'), author: ref(a.id), authors: [ref(a.id, { _key: 'k' })] })
    const { items } = await store.query({ type: 'post', filter: { slug: 'expand' }, expand: ['author', 'authors'] })
    expect(items[0]).toMatchObject({ author: { name: 'Exp', _id: a.id }, authors: [{ name: 'Exp', _key: 'k' }] })
  })
})

describe('queries', () => {
  beforeAll(async () => {
    for (const [i, title] of ['Alpha 100%', 'Beta', 'Gamma'].entries()) await live({ _type: 'post', title: `Q ${title}`, rank: 10 + i, featured: i === 1, tags: ['q', `t${i}`] })
  })
  const titles = async (options: object) => (await store.query({ type: 'post', order: [{ field: 'rank' }], ...options })).items.map((d) => d.title.slice(2))
  it('finds what is not published yet', async () => {
    const waiting = async () => (await store.query({ type: 'post', unpublished: true, perspective: 'draft', limit: 200 })).items.map((d: any) => d._id)
    const { items } = await store.list({ type: 'post', perspective: 'draft', limit: 200 })
    expect((await waiting()).sort()).toEqual(items.filter((d) => d.status === 'draft' || d.hasChanges).map((d) => d.id).sort())
    expect((await waiting()).length).toBeLessThan(items.length)
  })

  it('filters, orders and pages', async () => {
    expect(await titles({ filter: { rank: { gte: 11 } } })).toEqual(['Beta', 'Gamma'])
    expect(await titles({ filter: { featured: true } })).toEqual(['Beta'])
    expect(await titles({ filter: { tags: { contains: 't2' } } })).toEqual(['Gamma'])
    expect(await titles({ filter: { title: { match: '100%' } } })).toEqual(['Alpha 100%'])
    expect(await titles({ filter: { rank: { in: [10, 12] } }, order: [{ field: 'rank', direction: 'desc' }] })).toEqual(['Gamma', 'Alpha 100%'])
    expect(await titles({ filter: { rank: { defined: true } }, limit: 1, offset: 1 })).toEqual(['Beta'])
  })
  it('searches values but not internal keys', async () => {
    expect(await titles({ search: 'q gam' })).toEqual(['Gamma'])
    expect((await store.query({ type: 'author', search: 'author' })).total).toBe(0)
  })
  describe('search', () => {
    const block = (...texts: string[]) => ({ _type: 'block', _key: 'b', style: 'normal', markDefs: [], children: texts.map((text, i) => ({ _type: 'span', _key: `s${i}`, text, marks: i % 2 ? ['strong'] : [] })) })
    const find = async (search: string, options: object = {}) => (await store.list({ type: 'post', perspective: 'draft', search, ...options })).items.map((d) => d.id)
    beforeAll(async () => {
      await live({ _type: 'post', title: 'Kinderzwemles', body: [block('Een glas water bij het Caf', 'é', ' op de hoek')] }, 'swim')
      await create({ _type: 'post', title: 'Koffie', body: [block('Bij ons café. Een zwemles hoort daar niet bij')] }, 'coffee')
      await create({ _type: 'post', title: 'Zwemles', tags: ['100%_puur'] }, 'lesson')
    })
    it('puts the best matches first', async () => {
      expect(await find('zwemles')).toEqual(['lesson', 'swim', 'coffee'])
      expect(await find('zwemles', { order: [{ field: 'title' }] })).toEqual(['swim', 'coffee', 'lesson'])
      expect((await store.list({ type: 'post', perspective: 'draft', search: 'zwemles', limit: 1 })).total).toBe(3)
    })
    it('ignores accents, capitals and formatting, and takes signs as they are', async () => {
      expect((await find('CAFE')).sort()).toEqual(['coffee', 'swim'])
      expect(await find('Café glas')).toEqual(['swim'])
      expect(await find('strong')).toEqual([])
      expect(await find('100%_')).toEqual(['lesson'])
      expect(await find('1_0')).toEqual([])
    })
    it('follows every change, and keeps drafts from visitors', async () => {
      const visitors = async (search: string) => (await store.query({ type: 'post', search })).items.map((d) => d._id)
      const a = await live({ _type: 'post', title: 'Eerstewoord' }, 'moving')
      const b = await store.save(a.id, { _type: 'post', title: 'Tweedewoord' }, a.rev)
      expect([await find('eerstewoord'), await find('tweedewoord'), await visitors('eerstewoord'), await visitors('tweedewoord')]).toEqual([[], ['moving'], ['moving'], []])
      const c = await store.publish(a.id, b.rev)
      expect([await visitors('eerstewoord'), await visitors('tweedewoord')]).toEqual([[], ['moving']])
      const d = await store.unpublish(a.id, c.rev)
      expect([await find('tweedewoord'), await visitors('tweedewoord')]).toEqual([['moving'], []])
      await expect(store.save(a.id, { _type: 'post', title: 'Verloren' }, c.rev)).rejects.toMatchObject({ code: 'rev_mismatch' })
      expect([await find('verloren'), (await store.find(a.id))!.rev]).toEqual([[], d.rev])
      await store.remove(a.id)
      expect((await db.execute(`SELECT * FROM search_texts WHERE document_id = 'moving'`)).rows).toEqual([])
    })
    it('catches up with documents that were written without it', async () => {
      await store.refreshSearch()
      await db.execute(`DELETE FROM search_texts WHERE document_id = 'swim'`)
      await db.execute(`UPDATE documents SET rev = 'other', draft_json = json_set(draft_json, '$.title', 'Buitenom') WHERE id = 'coffee'`)
      expect(await store.refreshSearch()).toBe(2)
      expect([await find('kinderzwemles'), await find('buitenom'), await store.refreshSearch()]).toEqual([['swim'], ['coffee'], 0])
    })
  })
  it('imports nothing when one of the ids is wrong or there twice', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `import-${i}`, draft: { _type: 'post', title: `${i}` }, published: null, createdAt: 1, updatedAt: 1 }))
    const last = (more: object) => [...many, { ...many[0], ...more }]
    await expect(store.importMany(last({ id: 'not valid' }))).rejects.toThrow('Invalid document id "not valid"')
    for (const replace of [false, true]) await expect(store.importMany(last({ draft: { _type: 'post', title: 'Other' } }), { replace })).rejects.toThrow('The id "import-0" is there twice. Give each document an id of its own')
    expect((await store.getMany(many.map((d) => d.id))).size).toBe(0)
    expect((await store.importMany(many)).created).toHaveLength(60)
    for (const d of many) await store.remove(d.id)
  })
  it('refuses unsafe field paths', () => {
    expect(() => compileQuery({ filter: { "x') OR 1=1 --": 1 } })).toThrow('Invalid field path')
    expect(() => compileQuery({ order: [{ field: 'a;drop' }] })).toThrow('Invalid field path')
  })
  it('uses the index for declared fields and slugs', async () => {
    for (const [filter, index] of [[{ rank: 10 }, 'idx_x_published_rank'], [{ slug: 'a' }, 'idx_docs_published_slug']] as const) {
      const { select } = compileQuery({ type: 'post', filter }, ['rank'])
      const { rows } = await db.execute(`EXPLAIN QUERY PLAN ${select.sql}`, select.args)
      expect(rows.map((r) => r.detail).join()).toContain(index)
    }
  })
  it('migrates repeatedly and adds indexes to existing data', async () => {
    await migrate(db, ['rank'])
    await ensureIndexedFields(db, ['title'])
    const { rows } = await db.execute(`SELECT x_published_title AS t FROM documents WHERE x_published_rank = 10`)
    expect(rows[0].t).toBe('Q Alpha 100%')
    await expect(ensureIndexedFields(db, ["a') --"])).rejects.toThrow('not a plain field path')
  })
})
