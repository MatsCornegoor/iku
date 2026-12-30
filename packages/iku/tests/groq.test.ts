import { parse } from 'groq-js'
import { beforeAll, describe, expect, it } from 'vitest'
import { type ContentStore, createContentStore, type ImportedDocument } from '@/core/content-store'
import type { Db } from '@/core/db'
import { createGroq, type Groq, scopesOf } from '@/core/groq'
import { createMediaStore } from '@/core/media-store'
import { compileSchema } from '@/core/schema'
import { testDb } from './helpers'

const doc = (id: string, content: Record<string, any>, draft = content): ImportedDocument => ({ id, draft, published: content, createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000 })
const ref = (id: string, extra = {}) => ({ _type: 'reference', _ref: id, ...extra })
let db: Db, content: ContentStore, groq: Groq
let statements: string[] = []

beforeAll(async () => {
  db = await testDb()
  const watched: Db = { ...db, execute: (sql, args) => { statements.push(sql); return db.execute(sql, args) } }
  content = createContentStore({ db: watched, schema: compileSchema([{ name: 'post', type: 'document', fields: [{ name: 'title', type: 'string' }] }]) })
  const media = createMediaStore({ db: watched, storage: { name: 'local' } as any })
  await content.importMany([
    doc('p1', { _type: 'post', title: 'One', slug: { _type: 'slug', current: 'one' }, rank: 2, author: ref('a1'), tags: [ref('t1', { _key: 'x' }), ref('t2', { _key: 'y' })], cover: { _type: 'image', asset: ref('image-1') } }, { _type: 'post', title: 'One, changed' }),
    doc('p2', { _type: 'post', title: 'Two', slug: { _type: 'slug', current: 'two' }, rank: 1, author: ref('a1') }),
    { ...doc('p3', { _type: 'post', title: 'Never published' }), published: null },
    doc('a1', { _type: 'author', name: 'Ada', city: ref('c1') }), doc('c1', { _type: 'city', name: 'London' }),
    doc('t1', { _type: 'tag', name: 'x' }), doc('t2', { _type: 'tag', name: 'y' }),
  ])
  await db.execute(`INSERT INTO media_assets VALUES ('image-1', 'k/a.png', 'https://files.example/k/a.png', 'image/png', 10, '{"filename":"a.png","width":40,"height":20}', 1)`)
  groq = createGroq({ content, assets: media.getMany })
})

describe('GROQ', () => {
  it('filters, sorts, slices and projects', async () => {
    expect(await groq('*[_type == "post"] | order(rank asc){ title, "slug": slug.current }')).toEqual([{ title: 'Two', slug: 'two' }, { title: 'One', slug: 'one' }])
    expect(await groq('*[_type == "post" && slug.current == $slug][0].title', { slug: 'one' })).toBe('One')
    expect(await groq('{ "posts": count(*[_type == "post"]), "first": *[_type == "tag"][0].name }')).toEqual({ posts: 2, first: 'x' })
    expect(await groq('*[_type == "nothing"][0]')).toBeNull()
  })

  it('follows references, also through each other and in lists', async () => {
    expect(await groq('*[_id == "p1"][0]{ author->{ name, "city": city->name }, "tags": tags[]->name }')).toEqual({ author: { name: 'Ada', city: 'London' }, tags: ['x', 'y'] })
    expect(await groq('*[_type == "author"]{ name, "posts": *[_type == "post" && references(^._id)] | order(title).title }')).toEqual([{ name: 'Ada', posts: ['One', 'Two'] }])
  })

  it('gives images their address and size', async () => {
    expect(await groq('*[_id == "p1"][0].cover.asset->{ url, "width": metadata.dimensions.width, _type }')).toEqual({ url: 'https://files.example/k/a.png', width: 40, _type: 'sanity.imageAsset' })
    expect(await groq('*[_type == "sanity.imageAsset"].originalFilename')).toEqual(['a.png'])
  })

  it('shows drafts only when asked', async () => {
    expect(await groq('*[_type == "post"].title')).toEqual(['One', 'Two'])
    expect(await groq('*[_type == "post"].title', {}, { perspective: 'draft' })).toEqual(['One, changed', 'Two', 'Never published'])
  })

  it('looks up references together, per level', async () => {
    statements = []
    await groq('*[_type == "post"]{ "tags": tags[]->name, author->{ name } }')
    // The posts, then documents and files once per level: tags and authors, then the author's city.
    expect(statements).toHaveLength(3 + 2)
  })

  it('loads only what a filter can match', () => {
    const scopes = (query: string, params = {}) => scopesOf(parse(query, { params }))
    expect(scopes('*[_type == "post" && (slug.current == $s) && views > 3]', { s: 'a' })).toEqual([{ types: ['post'], slugs: ['a'] }])
    expect(scopes('*[_type in $types][0]', { types: ['a', 'b'] })).toEqual([{ types: ['a', 'b'] }])
    expect(scopes('*[_type == "post"]{ "more": *[_id in ["x", "y"]] }')).toEqual([{ types: ['post'] }, { ids: ['x', 'y'] }])
    // Nothing certain is known here, so everything has to be loaded.
    for (const query of ['*', '*[_type == "a" || featured]', '*[_type == kind]', '*[!(_type == "a")]', '*[_type != "a"]']) expect(scopes(query)).toEqual([{}])
  })

  it('explains mistakes', async () => {
    await expect(groq('*[_type ==')).rejects.toMatchObject({ status: 400, message: expect.stringContaining('not valid') })
    await expect(groq('*[_type == $missing]')).rejects.toMatchObject({ status: 400 })
  })
})
