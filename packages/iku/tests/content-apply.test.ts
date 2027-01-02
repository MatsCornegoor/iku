import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyContent } from '@/cli/content/apply'
import { contentApply, contentDelete } from '@/cli/content/commands'
import { readContent } from '@/cli/content/read'
import { targetOf } from '@/cli/content/target'
import { folderModel } from '@/cli/content-model'
import { imageSize } from '@/cli/image-size'
import { defineConfig } from '@/core/config'
import type { Db } from '@/core/db'
import { readEnv } from '@/core/env'
import { createHandlers } from '@/next/handlers'
import { type Cms, createCms } from '@/server/cms'
import { contentModel } from '@/server/content-model'
import { tempDir, testDb } from './helpers'

const bytes = (base64: string) => Buffer.from(base64, 'base64')
/** The first part of real files, 31 × 17, and 40 × 30 for those with transparency. */
const IMAGES = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAB8AAAAR', gif: 'R0lGODlhHwARAA==',
  jpeg: '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMgD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xACNAAEBAQEAAAAAAAAAAAAAAAAGAAcFAQACAwEBAQAAAAAAAAAAAAAABgUHCAQDAhAAAQMBBQcFAQEAAAAAAAAAAgEDBAUGBxESABPDhEUiITa0dQgyFEFCEQAABQEFAg0FAAMBAAAAAAACAwEEBQAGEwcREiEUw4PEhUZEMXazN3S1NRVBIyIyJhZRM//AABEIABEAHwM=',
  lossy: 'UklGRogBAABXRUJQVlA4IHwBAAAwCwCdASofABEA', lossless: 'UklGRpoAAABXRUJQVlA4TI4AAAAvHgAEAA==', alpha: 'UklGRnIAAABXRUJQVlA4WAoAAAAQAAAAJwAAHQAA',
  avif: 'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAGNbWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAsaWxvYwAAAABEAAACAAEAAAABAAABxgAAACMAAgAAAAEAAAG1AAAAEQAAAEJpaW5mAAAAAAACAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAAAaaW5mZQIAAAAAAgAAYXYwMUFscGhhAAAAABppcmVmAAAAAAAAAA5hdXhsAAIAAQABAAAAw2lwcnAAAACdaXBjbwAAABRpc3BlAAAAAAAAACgAAAAeAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgSAAAAAAABNjb2xybmNseAABAA0ABoAAAAAOcGl4aQAAAAABCAAAAAxhdjFDgQAcAAAAADhhdXhDAAAAAHVybjptcGVnOm1wZWdCOmNpY3A6c3lzdGVtczphdXhpbGlhcnk6YWxwaGEAAAAAHmlwbWEAAAAAAAAAAgABBAECgwQAAgQBBYYH',
  turned: 'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAD8bWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABJAAAAXYAAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAdGlwcnAAAABUaXBjbwAAABRpc3BlAAAAAAAAAB8AAAARAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgSAAAAAAABNjb2xybmNseAABAA0ABoAAAAAJaXJvdAEAAAAYaXBtYQAAAAAAAAABAAEFAQKDBIU=',
}
const PNG = bytes(IMAGES.png)
const OTHER_PNG = Buffer.concat([PNG, Buffer.from('other')])

const ref = (id: string) => ({ _type: 'reference', _ref: id })
const slug = (current: string) => ({ _type: 'slug', current })
const image = (asset: string, more: object = {}) => ({ _type: 'image', asset, ...more })

const config = defineConfig({
  title: 'T', routes: { page: '' },
  translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page'] },
  types: [
    { name: 'page', type: 'document', fields: [
      { name: 'title', type: 'string', validation: (rule) => rule.required() }, { name: 'slug', type: 'slug' },
      { name: 'cover', type: 'image', fields: [{ name: 'alt', type: 'string' }] }, { name: 'photo', type: 'image' }, { name: 'menu', type: 'file', options: { accept: '.pdf' } },
      { name: 'kind', type: 'string', options: { list: ['plain', 'special'] } }, { name: 'count', type: 'number' },
      { name: 'related', type: 'array', of: [{ type: 'reference', to: [{ type: 'page' }, { type: 'note' }] }] },
      { name: 'sections', type: 'array', of: [{ name: 'hero', type: 'object', fields: [{ name: 'heading', type: 'string', validation: (rule) => rule.required() }] }, { name: 'quote', type: 'object', fields: [{ name: 'text', type: 'text' }] }] },
      { name: 'body', type: 'array', of: [{ type: 'block' }, { type: 'image' }] },
      { name: 'small', type: 'array', of: [{ type: 'block', styles: [], lists: [], marks: { decorators: [], annotations: [] } }] },
      { name: 'day', type: 'date' }, { name: 'moment', type: 'datetime' }, { name: 'place', type: 'geopoint' },
      { name: 'imported', type: 'string', readOnly: true }, { name: 'secret', type: 'string', hidden: ({ currentUser }) => currentUser?.role !== 'admin', validation: (rule) => rule.max(3) },
    ] },
    { name: 'note', type: 'document', ai: false, fields: [{ name: 'title', type: 'string' }, { name: 'page', type: 'reference', to: [{ type: 'page' }] }] },
  ],
})

let db: Db
let cms: Cms
const mediaDir = tempDir()
const env = readEnv({ MEDIA_DIR: mediaDir })
beforeEach(async () => { db = await testDb(config.indexedFields); cms = await createCms(config, { db, env }) })

/** A folder with these files. Objects become JSON. */
function folder(files: Record<string, unknown>, root = tempDir()) {
  for (const [path, content] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content)) }
  return root
}
const page = (id: string, more: object = {}) => ({ _id: id, _type: 'page', title: id, slug: slug(id), ...more })
const actions = (plan: { documents: { id: string; action: string; publish: boolean }[] }) => Object.fromEntries(plan.documents.map((d) => [d.id, `${d.action}${d.publish ? '+publish' : ''}`]))
const problems = (plan: { errors: { path?: string; message: string; fix?: string }[] }) => Object.fromEntries(plan.errors.map((e) => [e.path ?? '', `${e.message} | ${e.fix}`]))
const count = async (table: string) => Number((await db.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0].n)

describe('applying a folder', () => {
  it('saves drafts with files, and does nothing the second time', async () => {
    const root = folder({ 'pages/home.json': page('home', { cover: image('./images/a.png', { alt: 'A' }), body: { _markdown: 'Hello **you**' }, sections: [{ _type: 'hero', heading: 'Hi' }] }), 'more.json': [page('about'), { _id: 'n', _type: 'note' }], 'images/a.png': PNG })
    const first = await applyContent(cms, root)
    expect(first).toMatchObject({ errors: [], written: true })
    expect(actions(first)).toEqual({ about: 'create', n: 'create', home: 'create' })
    const home = await cms.content.get('home')
    expect(home).toMatchObject({ status: 'draft', draft: { language: 'en', sections: [{ _type: 'hero', _key: expect.any(String) }], body: [{ _type: 'block', _key: expect.any(String), children: [{ text: 'Hello ' }, { text: 'you', marks: ['strong'] }] }] } })
    expect(home.draft).not.toHaveProperty('_id')
    expect(await cms.media.get(home.draft.cover.asset._ref)).toMatchObject({ mimeType: 'image/png', meta: { filename: 'a.png', width: 31, height: 17, alt: 'A' } })
    expect((await cms.content.versions('home')).map((v) => [v.kind, v.user])).toEqual([['imported', null]])

    const second = await applyContent(cms, root)
    expect(actions(second)).toEqual({ about: 'none', n: 'none', home: 'none' })
    expect(second.uploads).toEqual([])
    expect((await cms.content.get('home')).rev).toBe(home.rev)
  })

  it('writes nothing with dryRun, or when anything is wrong', async () => {
    const root = folder({ 'a.json': page('a', { cover: image('./a.png') }), 'a.png': PNG })
    expect(await applyContent(cms, root, { dryRun: true })).toMatchObject({ written: false, documents: [{ action: 'create' }], uploads: [{ file: 'a.png' }] })
    folder({ 'b.json': { ...page('b'), titel: 'x' } }, root)
    expect((await applyContent(cms, root)).written).toBe(false)
    expect([await count('documents'), await count('media_assets')]).toEqual([0, 0])
  })

  it('leaves what someone changed since alone, until it may replace it', async () => {
    const root = folder({ 'a.json': page('a'), 'b.json': page('b') })
    await applyContent(cms, root, { publish: true })
    const a = await cms.content.get('a')
    await cms.content.save('a', { ...a.draft, title: 'By an editor' }, a.rev)
    // Publishing without a change, which is not a reason to stop.
    const b = await cms.content.get('b')
    await cms.content.publish('b', b.rev)
    folder({ 'a.json': page('a', { title: 'New' }), 'b.json': page('b', { title: 'New' }) }, root)
    const again = await applyContent(cms, root, { publish: true })
    expect(actions(again)).toEqual({ a: 'skip', b: 'update+publish' })
    expect(again.documents[0].reason).toContain('changed in the studio')
    expect((await cms.content.get('a')).draft.title).toBe('By an editor')
    expect((await cms.content.get('b')).published!.title).toBe('New')
    expect(actions(await applyContent(cms, root, { replace: true }))).toEqual({ a: 'update', b: 'none' })
    expect((await cms.content.get('a')).draft.title).toBe('New')
    expect((await cms.content.versions('a')).map((v) => v.kind)).toEqual(['imported', 'edited', 'published', 'imported'])
  })

  it('sees an older version that was put back, and a page that was taken offline', async () => {
    const root = folder({ 'a.json': page('a'), 'b.json': page('b') })
    await applyContent(cms, root, { publish: true })
    folder({ 'a.json': page('a', { title: 'Two' }) }, root)
    await applyContent(cms, root)
    await cms.content.discard('a', (await cms.content.get('a')).rev)
    await cms.content.unpublish('b', (await cms.content.get('b')).rev)
    const plan = await applyContent(cms, root, { publish: true })
    expect(plan.documents.map((d) => [d.action, d.reason])).toEqual([['skip', 'was changed in the studio since the last time'], ['skip', 'was taken offline in the studio']])
  })

  it('does not touch a document that came from elsewhere', async () => {
    await cms.content.save('a', { _type: 'page', title: 'Mine' }, null)
    expect((await applyContent(cms, folder({ 'a.json': page('a') }))).documents).toMatchObject([{ action: 'skip', reason: expect.stringContaining('not made from this folder') }])
    const plain = await createCms(defineConfig({ title: 'T', history: false, types: [{ name: 'page', type: 'document', fields: [{ name: 'title', type: 'string' }] }] }), { db: await testDb(), env })
    const file = (title: string) => folder({ 'a.json': { _id: 'a', _type: 'page', title } })
    await applyContent(plain, file('1'))
    expect(actions(await applyContent(plain, file('2')))).toEqual({ a: 'update' })
    const a = await plain.content.get('a')
    await plain.content.save('a', { ...a.draft, title: 'x' }, a.rev)
    expect(actions(await applyContent(plain, file('3')))).toEqual({ a: 'skip' })
  })

  it('makes a new file of a picture that changed, so that the page that is online keeps the old one', async () => {
    const root = folder({ 'a.json': page('a', { cover: image('./a.png') }), 'a.png': PNG })
    await applyContent(cms, root, { publish: true })
    folder({ 'a.png': OTHER_PNG }, root)
    expect(actions(await applyContent(cms, root))).toEqual({ a: 'update' })
    const { draft, published } = await cms.content.get('a')
    expect(draft.cover.asset._ref).not.toBe(published!.cover.asset._ref)
    expect(await count('media_assets')).toBe(2)
  })

  it('keeps an alternative text with the file when the field has no place for it', async () => {
    const root = folder({ 'a.json': page('a', { photo: image('./a.png', { alt: 'Bread' }) }), 'a.png': PNG })
    await applyContent(cms, root)
    const { photo } = (await cms.content.get('a')).draft
    expect(photo).not.toHaveProperty('alt')
    expect((await cms.media.get(photo.asset._ref)).meta.alt).toBe('Bread')
    await cms.media.update(photo.asset._ref, { alt: 'By an editor' })
    expect((await applyContent(cms, root)).warnings).toMatchObject([{ path: 'photo.alt' }])
    expect((await cms.media.get(photo.asset._ref)).meta.alt).toBe('By an editor')
    await applyContent(cms, root, { replace: true })
    expect((await cms.media.get(photo.asset._ref)).meta.alt).toBe('Bread')
  })
})

describe('publishing a folder', () => {
  it('puts documents that refer to each other online together', async () => {
    const root = folder({ 'a.json': page('a', { related: [ref('b'), ref('n')] }), 'b.json': page('b', { related: [ref('a')] }), 'n.json': { _id: 'n', _type: 'note', page: ref('a') } })
    expect(actions(await applyContent(cms, root))).toEqual({ a: 'create', b: 'create', n: 'create' })
    expect(actions(await applyContent(cms, root, { publish: true }))).toEqual({ a: 'none+publish', b: 'none+publish', n: 'none+publish' })
    for (const id of ['a', 'b', 'n']) expect(await cms.content.get(id)).toMatchObject({ status: 'published', hasChanges: false })
    const response = await createHandlers(async () => cms).GET(new NextRequest('http://localhost/api/cms/content/page/a?expand=related'), { params: Promise.resolve({ path: ['content', 'page', 'a'] }) })
    expect(JSON.stringify(await response.json())).toContain('"title":"b"')
  })

  it('publishes nothing when one is not valid, which a draft may be', async () => {
    const root = folder({ 'a.json': page('a', { related: [ref('b')] }), 'b.json': { _id: 'b', _type: 'page', secret: 'long', sections: [{ _type: 'hero', heading: '' }] } })
    const plan = await applyContent(cms, root, { publish: true })
    expect(Object.keys(problems(plan))).toEqual(['title', 'sections[0].heading', 'secret'])
    expect(await count('documents')).toBe(0)
    expect(await applyContent(cms, root)).toMatchObject({ written: true, warnings: [{ path: 'title' }, { path: 'sections[0].heading' }, { path: 'secret' }] })
  })

  it('needs what is left alone to be online', async () => {
    await cms.content.save('b', { _type: 'page', title: 'Mine' }, null)
    const root = folder({ 'a.json': page('a', { related: [ref('b')] }), 'b.json': page('b') })
    expect(problems(await applyContent(cms, root, { publish: true }))['related[0]']).toMatch(/"b" is not published, and is left alone.*--replace/)
  })

  it('finds slugs that are taken, and lets two documents trade them', async () => {
    const root = folder({ 'a.json': page('a', { slug: slug('x') }), 'b.json': page('b', { slug: slug('y') }) })
    await applyContent(cms, root, { publish: true })
    expect(problems(await applyContent(cms, folder({ 'c.json': page('c', { slug: slug('x') }) }), { publish: true })).slug).toContain('the page "a"')
    folder({ 'a.json': page('a', { slug: slug('y') }), 'b.json': page('b', { slug: slug('x') }) }, root)
    expect((await applyContent(cms, root, { publish: true })).errors).toEqual([])
    expect((await cms.content.get('a')).published!.slug.current).toBe('y')
    expect(problems(await applyContent(cms, folder({ 'c.json': [page('c', { slug: slug('z') }), page('d', { slug: slug('z') })] }), { publish: true })).slug).toContain('the page "c"')
  })

  it('fills in fields that are read-only, as another import does', async () => {
    const root = folder({ 'a.json': page('a', { imported: '1' }) })
    await applyContent(cms, root)
    folder({ 'a.json': page('a', { imported: '2' }) }, root)
    await applyContent(cms, root)
    expect((await cms.content.get('a')).draft.imported).toBe('2')
  })

  it('writes all documents or none when someone else is faster', async () => {
    await applyContent(cms, folder({ 'a.json': page('a') }))
    const a = await cms.content.get('a')
    const change = (id: string, rev: string | null) => ({ id, draft: { _type: 'page', title: 'new', slug: slug(id) }, rev, write: true, publish: true })
    await expect(cms.content.applyAll([change('b', null), change('a', 'old')])).rejects.toThrow('Run this again')
    await expect(cms.content.applyAll([change('b', null), change('a', null)])).rejects.toThrow('Run this again')
    expect(await cms.content.find('b')).toBeNull()
    expect(await cms.content.get('a')).toEqual(a)
  })
})

describe('translations in a folder', () => {
  it('links languages, which can have the same slug', async () => {
    const root = folder({ 'en.json': page('home'), 'nl.json': page('home-nl', { slug: slug('home'), language: 'nl', translationGroup: 'home' }) })
    expect((await applyContent(cms, root, { publish: true })).errors).toEqual([])
    expect((await cms.content.translationsOf('home')).map((r) => [r.id, r.draft.language])).toEqual([['home', 'en'], ['home-nl', 'nl']])
  })
  it('refuses links that do not fit', async () => {
    await cms.content.save('home', { _type: 'page', title: 'x' }, null)
    await cms.content.translate('home', 'nl')
    const wrong = async (more: object) => Object.values(problems(await applyContent(cms, folder({ 'x.json': page('x', more), 'n.json': { _id: 'n', _type: 'note' } }))))[0]
    expect(await wrong({ language: 'nl', translationGroup: 'home' })).toContain('"home-nl" is already the version in "nl"')
    expect(await wrong({ language: 'fr' })).toContain('not one of the languages')
    expect(await wrong({ translationGroup: 'home' })).toContain('needs a "language"')
    expect(await wrong({ language: 'nl', translationGroup: 'hom' })).toContain('There is no document')
    expect(await wrong({ language: 'nl', translationGroup: 'home-nl' })).toContain('Use "home"')
    expect(await wrong({ language: 'nl', translationGroup: 'n' })).toContain('type "note"')
  })
})

describe('what is wrong in a folder', () => {
  const errorsOf = async (more: object, files: Record<string, unknown> = {}) => problems(await applyContent(cms, folder({ 'a.json': page('a', more), ...files })))

  it('reports everything at once, with the place and a way out', async () => {
    const found = await errorsOf({ titel: 'x', _rev: '1', count: '3', kind: 'specail', slug: 'a b', related: ['b', ref('nope')], sections: [{ _type: 'heroo' }, { heading: 'x' }, { _type: 'hero', headng: 'x' }] })
    expect(found.titel).toMatch(/not a field of the type "page" \| Did you mean "title"\? The fields are: title, slug/)
    expect(found._rev).toContain('filled in by itself')
    expect(found.count).toContain('Expected a number, and found "3" | Write a number, without quotes')
    expect(found.kind).toContain('Use one of: "plain", "special"')
    expect(found.slug).toContain('{ "_type": "slug", "current": "lower-case-words" }')
    expect(found['related[0]']).toContain('the _id of a page or note')
    expect(found['related[1]']).toContain('There is no document with the _id "nope"')
    expect(found['sections[0]._type']).toContain('Did you mean "hero"?')
    expect(found['sections[1]']).toContain('Add "_type" with one of: "hero", "quote"')
    expect(found['sections[2].headng']).toContain('Did you mean "heading"?')
  })

  it('refuses days that do not exist', async () => {
    for (const day of ['2026-02-31', '2026-02-29', '2026-04-31']) {
      const found = await errorsOf({ day, moment: `${day}T09:00:00.000Z` })
      expect(found).toEqual({ day: `Expected a date, and found "${day}" | Write "2026-01-31"`, moment: `Expected a date and time, and found "${day}T09:00:00.000Z" | Write "2026-01-31T09:00:00.000Z"` })
    }
    expect(await errorsOf({ day: '2028-02-29', moment: '2026-12-31T23:30:00-05:00' })).toEqual({})
  })

  it('refuses what it would otherwise leave out or store as it is', async () => {
    const place = { _type: 'geopoint', lat: 1, lng: 2 }
    const cover = (more: object) => image('./a.png', more)
    const found = await errorsOf({
      place: { ...place, alt: '12' },
      cover: cover({ hotspot: { x: 0.5, y: 0.5, z: 1 }, crop: { top: 0, bottom: 0, left: 0, right: 0, tpo: 1 } }),
      body: [{ _type: 'block', level: 2, children: [{ text: 'x' }] }],
    }, { 'a.png': PNG })
    expect(found).toEqual({
      'place.alt': 'Expected a number, and found "12" | Write a number, without quotes',
      'cover.hotspot.z': '"z" does not belong in a hotspot | Write { "x": 0.5, "y": 0.5 }, with numbers from 0 to 1',
      'cover.crop.tpo': '"tpo" does not belong in a crop | Write { "top": 0, "bottom": 0, "left": 0, "right": 0 }, with numbers from 0 to 1',
      'body[0].level': 'A "level" needs a "listItem" | Add "listItem": "bullet", or leave out the level',
    })
    // What the studio and Sanity store is fine.
    expect(await errorsOf({
      place: { ...place, alt: 12 }, body: [{ _type: 'block', listItem: 'bullet', level: 2, children: [{ text: 'x' }] }],
      cover: cover({ hotspot: { _type: 'sanity.imageHotspot', x: 0.5, y: 0.5, width: 1, height: 1 }, crop: { _type: 'sanity.imageCrop', top: 0, bottom: 0, left: 0, right: 0 } }),
    }, { 'a.png': PNG })).toEqual({})
    expect(await errorsOf({ place: { ...place, alt: null } })).toEqual({})
  })

  it('keeps files inside the folder, and to the types and sizes of the library', async () => {
    const outside = folder({ 'secret.png': PNG })
    const root = folder({ 'a.png': PNG, 'fake.jpg': PNG, 'empty.png': '', 'x.exe': 'x', 'note.txt': 'x' })
    symlinkSync(join(outside, 'secret.png'), join(root, 'link.png'))
    symlinkSync(outside, join(root, 'linked'))
    symlinkSync(join(root, 'a.png'), join(root, 'fine.png'))
    const wrong = async (asset: string, field = 'cover') => {
      folder({ 'a.json': page('a', { [field]: { _type: field === 'menu' ? 'file' : 'image', asset } }) }, root)
      return readContent(root, config).errors.find((e) => e.path)?.message
    }
    for (const path of ['../secret.png', './b/../../secret.png']) expect(await wrong(path)).toContain('".."')
    for (const path of [join(outside, 'secret.png'), '~/x.png', 'C:\\x.png']) expect(await wrong(path)).toContain('outside the folder')
    for (const path of ['https://example.com/a.png', 'file:///etc/passwd', '//example.com/a.png', 'data:image/png;base64,AAAA']) expect(await wrong(path)).toContain('not downloaded')
    for (const path of ['link.png', './linked/secret.png']) expect(await wrong(path)).toContain('link to something outside')
    expect(await wrong('nope.png')).toContain('There is no file')
    expect(await wrong('x.exe')).toContain('not allowed')
    expect(await wrong('empty.png')).toContain('empty')
    expect(await wrong('fake.jpg')).toContain('of type image/png')
    expect(await wrong('note.txt')).toContain('does not take')
    expect(await wrong('note.txt', 'menu')).toContain('does not take')
    expect(await wrong('fine.png')).toBeUndefined()
  })

  it('explains files that are not documents', async () => {
    const { errors } = readContent(folder({ 'broken.json': '{ "a": 1, }', 'package.json': { name: 'x' }, 'type.json': { _id: 'x', _type: 'pgae' }, 'id.json': { _id: 'drafts.x', _type: 'page' }, 'a.json': page('a'), 'b.json': page('a') }), config)
    expect(errors.map((e) => e.file)).toEqual(['b.json', 'broken.json', 'id.json', 'package.json', 'type.json'])
    expect(readContent(folder({ 'readme.md': '' }), config).errors).toHaveLength(1)
    expect(() => readContent('/nope', config)).toThrow('not a folder')
  })

  it('gives json that a program can read, also when the folder does not exist', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubEnv('LIBSQL_URL', `file:${join(tempDir(), 'cms.db')}`)
    try {
      expect(await contentApply('/nope', async () => config, { json: true })).toBe(false)
      expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ ok: false, written: false, errors: [{ message: '/nope is not a folder' }] })
    } finally { log.mockRestore(); vi.unstubAllEnvs() }
  })

  it('makes no database for a dry run', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const file = join(tempDir(), 'data', 'cms.db')
    vi.stubEnv('LIBSQL_URL', `file:${file}`)
    try {
      expect(await contentApply(folder({ 'a.json': page('a') }), async () => config, { json: true, dryRun: true })).toBe(true)
      expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({ ok: true, written: false, target: { database: { remote: false } }, documents: [{ id: 'a', action: 'create' }] })
      expect(existsSync(file)).toBe(false)
    } finally { log.mockRestore(); vi.unstubAllEnvs() }
  })

  it('deletes documents by id, unless another one refers to them', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubEnv('LIBSQL_URL', `file:${join(tempDir(), 'cms.db')}`)
    try {
      const open = async () => config
      await contentApply(folder({ 'a.json': [page('a', { related: [ref('b')] }), page('b')] }), open, { publish: true })
      await expect(contentDelete([], open)).rejects.toThrow('Give the id')
      await expect(contentDelete(['a', 'x'], open)).rejects.toThrow('There is no document "x". Nothing was deleted')
      await expect(contentDelete(['b'], open)).rejects.toThrow('"b" was not deleted. Cannot delete: used by "a". Remove that reference first')
      await contentDelete(['a', 'b'], open)
      await expect(contentDelete(['a'], open)).rejects.toThrow('no document "a"')
    } finally { log.mockRestore(); vi.unstubAllEnvs() }
  })

  it('shows a remote database without its secrets', () => {
    expect(targetOf(readEnv({ LIBSQL_URL: 'libsql://user:pass@acme.turso.io?authToken=secret' })).database).toEqual({ remote: true, place: 'libsql://acme.turso.io' })
  })
})

describe('Markdown in rich text', () => {
  const body = async (markdown: unknown, field = 'body') => {
    const plan = readContent(folder({ 'a.json': page('a', { [field]: markdown }), 'a.png': PNG }), config)
    return { blocks: plan.documents[0].content[field] as any[], errors: plan.errors.map((e) => `${e.path}: ${e.message}`) }
  }
  it('makes blocks', async () => {
    const { blocks, errors } = await body({ _markdown: '## Our *bread*\n\nSoft\nbreak, hard\\\nbreak &amp; [a **link**](/menu) `x` ~~y~~\n\n- One\n  1. Two\n- Three\n\n> Quote' })
    expect(errors).toEqual([])
    expect(blocks.map((b) => [b.style, b.listItem, b.level, b.children.map((c: any) => c.text).join('')])).toEqual([
      ['h2', undefined, undefined, 'Our bread'], ['normal', undefined, undefined, 'Soft break, hard\nbreak & a link x y'],
      ['normal', 'bullet', 1, 'One'], ['normal', 'number', 2, 'Two'], ['normal', 'bullet', 1, 'Three'], ['blockquote', undefined, undefined, 'Quote'],
    ])
    const [link] = blocks[1].markDefs
    expect(link).toMatchObject({ _type: 'link', href: '/menu' })
    expect(blocks[1].children.filter((c: any) => c.marks.length).map((c: any) => c.marks)).toEqual([[link._key], [link._key, 'strong'], ['code'], ['strike-through']])
    expect(new Set(blocks.map((b) => b._key)).size).toBe(6)
  })
  it('goes together with other things in a list', async () => {
    const { blocks, errors } = await body([{ _markdown: 'a\n\nb' }, image('./a.png'), { _markdown: 'c' }])
    expect(errors).toEqual([])
    expect(blocks.map((b) => b._type)).toEqual(['block', 'block', 'image', 'block'])
  })
  it('refuses what the field does not allow', async () => {
    for (const text of ['# x', '**x**', '- x', '> x', '[x](/y)', '`x`']) expect((await body({ _markdown: text }, 'small')).errors, text).toHaveLength(1)
    expect((await body({ _markdown: 'See www.example.com' }, 'small')).errors).toEqual([])
    for (const text of ['<b>x</b>', '![x](a.png)', '```\nx\n```', '---', '| a |\n|---|\n| b |', '- [ ] x']) expect((await body({ _markdown: text })).errors.length, text).toBeGreaterThan(0)
    expect((await body({ _markdown: 'x' }, 'sections')).errors[0]).toContain('only possible in rich text')
    expect((await body('x')).errors[0]).toContain('Expected rich text')
  })
  it('points at the Markdown when a link is not valid', async () => {
    const plan = await applyContent(cms, folder({ 'a.json': page('a', { body: [{ _markdown: 'ok' }, { _markdown: 'one\n\n[two](javascript:x)' }] }) }), { publish: true })
    expect(plan.errors).toMatchObject([{ path: 'body[1]', message: expect.stringContaining('(at "two")') }])
  })
  it('also takes blocks', async () => {
    const { blocks, errors } = await body([{ _type: 'block', children: [{ text: 'x', marks: ['a'] }], markDefs: [{ _key: 'a', _type: 'link', href: '/x' }] }])
    expect(errors).toEqual([])
    expect(blocks[0]).toMatchObject({ style: 'normal', children: [{ _type: 'span', _key: expect.any(String), marks: ['a'] }] })
    expect((await body([{ _type: 'block', style: 'h9', children: [{ text: 'x', marks: ['nope'] }] }])).errors.map((e) => e.split(':')[0])).toEqual(['body[0].style', 'body[0].children[0].marks'])
  })
})

describe('the size of images', () => {
  const size = (name: keyof typeof IMAGES, type: string) => { const { width, height } = imageSize(bytes(IMAGES[name]), type)!; return [width, height] }
  it('reads each format', () => {
    expect([size('png', 'image/png'), size('gif', 'image/gif'), size('jpeg', 'image/jpeg'), size('lossy', 'image/webp'), size('lossless', 'image/webp')]).toEqual(Array(5).fill([31, 17]))
    expect([size('alpha', 'image/webp'), size('avif', 'image/avif')]).toEqual([[40, 30], [40, 30]])
    expect(size('turned', 'image/avif')).toEqual([17, 31])
  })
  it('turns a photo as its camera says', () => {
    const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
    const jpeg = bytes(IMAGES.jpeg)
    expect(imageSize(Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]), 'image/jpeg')).toEqual({ width: 17, height: 31 })
  })
  it('reads an SVG', () => {
    const svg = (attributes: string, before = '') => imageSize(Buffer.from(`${before}<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="1" height="1"/></svg>`), 'image/svg+xml')
    expect(svg('width="20" height="10px"', '<?xml version="1.0"?>\n<!-- <svg width="9" height="9"> -->\n')).toEqual({ width: 20, height: 10 })
    expect(svg('viewBox="0 0 40 30"')).toEqual({ width: 40, height: 30 })
    expect(svg('width="100%" height="100%" viewBox="0,0,40,30"')).toEqual({ width: 40, height: 30 })
    expect(svg('width="80" viewBox="0 0 40 30"')).toEqual({ width: 80, height: 60 })
    expect(svg('')).toBeUndefined()
  })
  it('refuses damaged files', () => {
    expect(() => imageSize(bytes(IMAGES.png).subarray(0, 18), 'image/png')).toThrow('damaged')
    expect(() => imageSize(Buffer.from('hi'), 'image/png')).toThrow('not an image')
  })
})

describe('the content model for a folder', () => {
  it('has every type, also those the assistant may not read', () => {
    const text = folderModel(config)
    expect(text).toContain('## page (Page)\n- title (required): string')
    expect(text).toContain('## note (Note)')
    expect(text).toContain('Private')
    expect(text).toContain('"translationGroup": "page-home"')
    expect(contentModel({ config })).not.toContain('## note')
  })
})
