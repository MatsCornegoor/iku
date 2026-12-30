import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkSanity, describeSanity, readSanity, writeSanity } from '@/cli/sanity'
import { defineConfig } from '@/core/config'
import { type Cms, createCms } from '@/server/cms'
import { tempDir } from './helpers'

const image = Buffer.from('not really a png')
const hash = createHash('sha1').update(image).digest('hex')
const imageId = `image-${hash}-40x30-png`
const config = defineConfig({
  title: 'Import', routes: {},
  types: [
    { name: 'book', type: 'document', publicApi: true, fields: [
      { name: 'title', type: 'string', validation: (r: any) => r.required() }, { name: 'slug', type: 'slug' },
      { name: 'cover', type: 'image' }, { name: 'writer', type: 'reference', to: [{ type: 'writer' }] },
    ] },
    { name: 'writer', type: 'document', publicApi: true, fields: [{ name: 'name', type: 'string' }] },
  ],
})
const stamps = { _createdAt: '2024-01-02T03:04:05Z', _updatedAt: '2024-02-03T04:05:06Z', _rev: 'abc' }
const lines = (cover: unknown) => [
  { _id: 'b1', _type: 'book', ...stamps, title: 'Live', slug: { _type: 'slug', current: 'live' }, cover, writer: { _type: 'reference', _ref: 'w1', _weak: true, _strengthenOnPublish: { type: 'writer' } } },
  { _id: 'drafts.b1', _type: 'book', ...stamps, _updatedAt: '2024-03-04T05:06:07Z', title: 'Being changed' },
  { _id: 'drafts.b2', _type: 'book', ...stamps, title: 'Never published' },
  { _id: 'b3', _type: 'book', ...stamps, subtitle: 'No title', writer: { _type: 'reference', _ref: 'gone' } },
  { _id: 'w1', _type: 'writer', ...stamps, name: 'Ada' },
  { _id: 'secret.w2', _type: 'writer', ...stamps, name: 'Hidden' },
  { _id: 'versions.r1.b1', _type: 'book', ...stamps, title: 'In a release' },
  { _id: '_.groups.public', _type: 'system.group', ...stamps },
  { _id: 'p1', _type: 'podcast', ...stamps },
]
const ndjson = (docs: unknown[]) => docs.map((d) => JSON.stringify(d)).join('\n')

let folder: string
let cms: Cms
beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'iku-test-'))
  cms = await createCms(config, { env: { LIBSQL_URL: `file:${folder}/cms.db`, MEDIA_DIR: `${folder}/media` } as any })
})
afterEach(() => { cms.db.close(); vi.unstubAllGlobals(); rmSync(folder, { recursive: true, force: true }) })

function exported(cover: unknown = { _type: 'image', _sanityAsset: `image@file://./images/${hash}-40x30.png` }) {
  const root = join(folder, 'export', 'production-export')
  const write = (path: string, content: string | Buffer) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), content) }
  write('data.ndjson', ndjson(lines(cover)))
  write('assets.json', JSON.stringify({ [`image-${hash}`]: { originalFilename: 'My Cover.png', mimeType: 'image/png' } }))
  write(`images/${hash}-40x30.png`, image)
  return root
}

describe('importing from Sanity', () => {
  it('reads an export archive and keeps drafts, ids, dates and files', async () => {
    const root = exported()
    const archive = join(folder, 'production.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', dirname(root), 'production-export'])
    const data = await readSanity({ file: archive })
    expect(await writeSanity(cms, data)).toMatchObject({ created: 6, files: 1, compressed: 0, failed: [] })
    await data.cleanup()

    const book = await cms.content.get('b1')
    expect(book.draft).toEqual({ _type: 'book', title: 'Being changed' })
    expect(book.published).toEqual({
      _type: 'book', title: 'Live', slug: { _type: 'slug', current: 'live' },
      cover: { _type: 'image', asset: { _type: 'reference', _ref: imageId } }, writer: { _type: 'reference', _ref: 'w1' },
    })
    expect(new Date(book.createdAt).toISOString()).toBe('2024-01-02T03:04:05.000Z')
    expect((await cms.content.get('b2')).published).toBeNull()
    expect((await cms.content.backlinks('w1')).map((d) => d.sourceId)).toEqual(['b1'])
    const { rows: [asset] } = await cms.db.execute('SELECT storage_key, meta_json FROM media_assets WHERE id = ?', [imageId])
    expect(String(asset.storage_key)).toMatch(/\/my-cover\.png$/)
    expect(JSON.parse(String(asset.meta_json))).toMatchObject({ width: 40, height: 30, filename: 'My Cover.png' })
    expect(readFileSync(join(folder, 'media', String(asset.storage_key)))).toEqual(image)
  })

  it('leaves edited documents alone unless asked to replace them', async () => {
    const root = exported()
    const run = async (options = {}) => writeSanity(cms, await readSanity({ file: root }), options)
    await run()
    const { rev } = await cms.content.get('w1')
    await cms.content.save('w1', { _type: 'writer', name: 'Changed here' }, rev)
    expect(await run()).toMatchObject({ created: 0, kept: 6, files: 0, existingFiles: 1 })
    expect((await cms.content.get('w1')).draft.name).toBe('Changed here')
    expect(await run({ replace: true })).toMatchObject({ replaced: 6 })
    expect((await cms.content.get('w1')).draft.name).toBe('Ada')
  })

  it('reports what does not fit the schema', async () => {
    const data = await readSanity({ file: exported() }, { skipTypes: ['unused'] })
    const report = await checkSanity(data, config)
    expect(report.types.book).toEqual({ published: 2, drafts: 2 })
    expect(report.unknownTypes).toEqual({ podcast: 1 })
    expect(report.unknownFields).toEqual([{ where: 'book.subtitle', count: 1 }])
    expect(report.problems.map((p) => p.where).sort()).toEqual(['book.title', 'book.writer'])
    expect(data.skipped).toEqual({ 'in an unpublished release': 1, 'internal to Sanity': 1 })
    expect(describeSanity(data, report).join('\n')).toContain('podcast (1)')
  })

  it('imports only the types asked for, with the files they use', async () => {
    const data = await readSanity({ file: exported() }, { types: ['writer'] })
    expect(data.documents.map((d) => d.id)).toEqual(['w1', 'secret.w2'])
    expect(data.assets).toEqual([])
  })

  it('never shows documents with a dot in their id to the public', async () => {
    await writeSanity(cms, await readSanity({ file: exported() }))
    const publicWriters = await cms.content.query({ type: 'writer', perspective: 'published', publicOnly: true })
    expect(publicWriters.items.map((d) => d._id)).toEqual(['w1'])
  })

  it('refuses files outside the export', async () => {
    writeFileSync(join(folder, 'private.png'), 'x')
    await expect(readSanity({ file: exported({ _sanityAsset: 'image@file://../../../private.png' }) })).rejects.toThrow('outside its own folder')
  })

  it('reads over the network, and replaces compressed images once it has a token', async () => {
    const url = `https://cdn.sanity.io/images/abc123/production/${hash}-40x30.png`
    const asset = { _id: imageId, _type: 'sanity.imageAsset', ...stamps, url, originalFilename: 'a.png', mimeType: 'image/png', size: image.length, metadata: { dimensions: { width: 40, height: 30 } } }
    const requests: { url: string; method: string; token: string | null }[] = []
    vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get('authorization')
      requests.push({ url: String(input), method: init.method ?? 'GET', token })
      if (String(input).includes('/data/export/')) return new Response(ndjson([asset, ...lines({ _type: 'image', asset: { _type: 'reference', _ref: imageId } })]))
      return new Response(token ? image : image.subarray(0, 5))
    })
    const source = { project: 'abc123', dataset: 'production' }
    const stored = async () => readFileSync(join(folder, 'media', String((await cms.db.execute('SELECT storage_key FROM media_assets')).rows[0].storage_key)))

    expect(await writeSanity(cms, await readSanity(source))).toMatchObject({ files: 1, compressed: 1 })
    expect((await stored()).length).toBe(5)
    expect(await writeSanity(cms, await readSanity({ ...source, token: 't' }), { token: 't' })).toMatchObject({ files: 1, compressed: 0 })
    expect(await stored()).toEqual(image)
    expect(requests.every((r) => r.method === 'GET')).toBe(true)
    expect(requests.at(-1)).toMatchObject({ url: `${url}?dlRaw=true`, token: 'Bearer t' })
  })

  it('stops when Sanity breaks off the export', async () => {
    vi.stubGlobal('fetch', async () => new Response(`${JSON.stringify(lines(undefined)[0])}\n{"error":{"description":"timed out"}}`))
    await expect(readSanity({ project: 'abc123', dataset: 'production' })).rejects.toThrow('timed out')
    expect(existsSync(join(folder, 'media'))).toBe(false)
  })
})

it('keeps the links of the Sanity translation plugin', async () => {
  const file = join(tempDir(), 'data.ndjson')
  const page = (_id: string, language: string) => ({ _id, _type: 'page', _createdAt: '2024-01-01T00:00:00Z', _updatedAt: '2024-01-01T00:00:00Z', title: _id, language })
  const link = (language: string, _ref: string) => ({ _key: language, value: { _type: 'reference', _ref } })
  writeFileSync(file, ndjson([page('a', 'nl'), page('b', 'en'), { ...page('b', 'en'), _id: 'drafts.b' }, { _id: 'm', _type: 'translation.metadata', translations: [link('nl', 'a'), link('en', 'b'), { _key: 'x' }] }]))
  const { documents } = await readSanity({ file }, { linkTranslations: true })
  expect(documents.map((d) => [d.id, d.draft.translationGroup, d.published?.translationGroup])).toEqual([['a', undefined, undefined], ['b', 'a', 'a']])
  expect((await readSanity({ file })).documents).toHaveLength(3)
})
