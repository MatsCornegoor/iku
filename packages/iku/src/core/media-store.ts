import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Row } from '@libsql/client'
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { Db } from './db.js'
import type { Env } from './env.js'
import { AppError, badRequest, conflict, notFound } from './errors.js'
import { log } from './log.js'

/** Where the app serves the API, and files kept on disk. */
const API = '/api/cms'
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024
/** The types of files that can be uploaded, with their extension. */
export const ALLOWED: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'image/heic': 'heic', 'image/tiff': 'tiff', 'image/x-icon': 'ico', 'video/quicktime': 'mov', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'font/woff2': 'woff2', 'font/woff': 'woff', 'text/vtt': 'vtt', 'application/json': 'json',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'application/pdf': 'pdf', 'application/zip': 'zip',
  'text/plain': 'txt', 'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}
export const mimeForKey = (key: string) =>
  Object.entries(ALLOWED).find(([, ext]) => key.endsWith(`.${ext}`))?.[0] ?? 'application/octet-stream'

/** What editors can say about a file. */
export interface AssetDetails { title?: string | null; alt?: string | null; description?: string | null; credit?: string | null; tags?: string[] }
export interface AssetMeta { filename?: string; width?: number; height?: number; title?: string; alt?: string; description?: string; credit?: string; tags?: string[] }
export interface Asset { id: string; key: string; url: string; mimeType: string; size: number; meta: AssetMeta; createdAt: number }
export interface UploadTicket { id: string; key: string; url: string; headers: Record<string, string> }

export interface StorageDriver {
  name: 's3' | 'local'
  uploadUrl(key: string, mimeType: string, size: number): Promise<string>
  publicUrl(key: string): string
  head(key: string): Promise<{ size: number; mimeType: string } | null>
  read(key: string): Promise<Readable>
  /** Stores a file from the server. Browsers use `uploadUrl`. */
  write(key: string, body: Readable, file: { mimeType: string; size: number }): Promise<void>
  delete(key: string): Promise<void>
  /** Throws when storage is not usable. */
  check(): Promise<void>
}

export function createS3Driver(env: Env): StorageDriver {
  const client = (endpoint?: string) => new S3Client({
    region: env.S3_REGION, endpoint, forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
    // R2 and browser uploads do not send the checksums newer SDKs add by default.
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  })
  const internal = client(env.S3_ENDPOINT)
  const signer = env.S3_PUBLIC_ENDPOINT ? client(env.S3_PUBLIC_ENDPOINT) : internal
  const Bucket = env.S3_BUCKET!
  return {
    name: 's3',
    uploadUrl: (Key, ContentType, ContentLength) => getSignedUrl(signer, new PutObjectCommand({ Bucket, Key, ContentType, ContentLength }), {
      expiresIn: 600,
      // Signing these means the browser cannot upload another type or a larger file than it asked for.
      signableHeaders: new Set(['content-type', 'content-length']),
    }),
    publicUrl: (key) => `${env.S3_PUBLIC_URL!.replace(/\/$/, '')}/${key}`,
    async head(Key) {
      try {
        const result = await internal.send(new HeadObjectCommand({ Bucket, Key }))
        return { size: result.ContentLength ?? 0, mimeType: result.ContentType ?? 'application/octet-stream' }
      } catch (error: any) {
        if (error?.$metadata?.httpStatusCode === 404) return null
        throw error
      }
    },
    read: async (Key) => (await internal.send(new GetObjectCommand({ Bucket, Key }))).Body as Readable,
    async write(Key, Body, { mimeType: ContentType, size: ContentLength }) { await internal.send(new PutObjectCommand({ Bucket, Key, Body, ContentType, ContentLength })) },
    async delete(Key) { await internal.send(new DeleteObjectCommand({ Bucket, Key })) },
    async check() {
      await internal.send(new HeadBucketCommand({ Bucket })).catch((error) => {
        const status = error?.$metadata?.httpStatusCode
        throw new Error(status === 404 ? `Bucket "${Bucket}" does not exist` : status === 403 ? `No access to bucket "${Bucket}"` : error.message)
      })
    },
  }
}

const KEY = /^\d{4}\/\d{2}\/[0-9a-f-]{36}\/[a-z0-9][a-z0-9.-]*$/

/** Files on disk, served by the app. For development and single-server installs without S3. */
export function createLocalDriver(directory: string) {
  const root = resolve(/* turbopackIgnore: true */ directory)
  const fileFor = (key: string) => {
    const file = join(root, key)
    if (!KEY.test(key) || !file.startsWith(root + sep)) throw badRequest('Invalid file key')
    return file
  }
  return {
    name: 'local' as const,
    uploadUrl: async (key: string) => `${API}/media/file/${key}`,
    publicUrl: (key: string) => `${API}/media/file/${key}`,
    async head(key: string) {
      const info = await stat(fileFor(key)).catch(() => null)
      return info?.isFile() ? { size: info.size, mimeType: mimeForKey(key) } : null
    },
    async read(key: string): Promise<Readable> {
      const file = fileFor(key)
      await (await open(file)).close()
      return createReadStream(file)
    },
    async write(key: string, body: Readable) {
      const file = fileFor(key)
      if (await stat(file).catch(() => null)) throw conflict('exists', 'This file was already uploaded')
      await mkdir(dirname(file), { recursive: true })
      const partial = `${file}.${randomUUID()}.part`
      let size = 0
      const limit = new Transform({
        transform(chunk, _encoding, done) {
          size += chunk.length
          done(size > MAX_UPLOAD_BYTES ? new AppError(413, 'too_large', 'This file is too large') : null, chunk)
        },
      })
      try {
        const handle = await open(partial, 'wx')
        await pipeline(body, limit, handle.createWriteStream())
        await rename(partial, file)
      } catch (error) {
        await rm(partial, { force: true })
        throw error
      }
    },
    async delete(key: string) { await rm(fileFor(key), { force: true }) },
    async check() { await mkdir(root, { recursive: true }) },
  } satisfies StorageDriver
}
export type LocalDriver = ReturnType<typeof createLocalDriver>

export const createStorage = (env: Env): StorageDriver => (env.S3_BUCKET ? createS3Driver(env) : createLocalDriver(env.MEDIA_DIR))

const field = (name: string) => `json_extract(meta_json, '$.${name}')`
const TAGS = `coalesce(${field('tags')}, '[]')`
const tidyTags = (tags: string[]) => [...new Set(tags.map((t) => t.trim()).filter(Boolean))].sort()
/** The choices for a list of files. Each is a piece of SQL of our own; what comes from outside only picks one. */
const documentType = `mime_type NOT LIKE 'image/%' AND mime_type NOT LIKE 'video/%' AND mime_type NOT LIKE 'audio/%'`
const KINDS = { image: `mime_type LIKE 'image/%'`, file: `mime_type NOT LIKE 'image/%'`, video: `mime_type LIKE 'video/%'`, audio: `mime_type LIKE 'audio/%'`, document: `(${documentType})` }
const inUse = 'EXISTS (SELECT 1 FROM doc_refs WHERE target_id = media_assets.id)'
const SHOW = { used: inUse, unused: `NOT ${inUse}`, 'no-alt': `(mime_type LIKE 'image/%' AND ${field('alt')} IS NULL)`, 'no-tags': `json_array_length(${TAGS}) = 0` }
const SHAPES = { landscape: '>', portrait: '<', square: '=' }
const byName = `coalesce(${field('title')}, ${field('filename')}, storage_key) COLLATE NOCASE`
const ORDERS = { newest: 'created_at DESC', oldest: 'created_at', name: byName, '-name': `${byName} DESC`, largest: 'size_bytes DESC', smallest: 'size_bytes' }
export const MEDIA_CHOICES = { kind: Object.keys(KINDS), show: Object.keys(SHOW), shape: Object.keys(SHAPES), order: Object.keys(ORDERS) }
export interface MediaQuery { search?: string; kind?: keyof typeof KINDS; show?: keyof typeof SHOW; shape?: keyof typeof SHAPES; order?: keyof typeof ORDERS; tag?: string; limit?: number; offset?: number }
export const MAX_LISTED = 1000

const splitName = (filename: string): [stem: string, extension: string] => {
  const clean = (text: string) => text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  const dot = filename.lastIndexOf('.')
  return [clean(dot > 0 ? filename.slice(0, dot) : filename).slice(0, 80) || 'file', dot > 0 ? clean(filename.slice(dot + 1)).slice(0, 10) : '']
}
/** The same id always gives the same folder, so running an import again finds its own files. */
const uuidFor = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

const toAsset = (row: Row): Asset => ({
  id: String(row.id), key: String(row.storage_key), url: String(row.public_url), mimeType: String(row.mime_type),
  size: Number(row.size_bytes), meta: JSON.parse(String(row.meta_json ?? '{}')), createdAt: Number(row.created_at),
})

export function createMediaStore({ db, storage }: { db: Db; storage: StorageDriver }) {
  /** The given files, or all of them. */
  async function getMany(ids?: string[]): Promise<Asset[]> {
    const { rows } = await db.execute(`SELECT * FROM media_assets ${ids ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''} ORDER BY id`, ids ? [JSON.stringify(ids)] : [])
    return rows.map(toAsset)
  }
  async function get(id: string): Promise<Asset> {
    const { rows } = await db.execute('SELECT * FROM media_assets WHERE id = ?', [id])
    if (!rows[0]) throw notFound('File')
    return toAsset(rows[0])
  }

  return {
    storage, getMany,
    get,

    async urls(ids: string[]): Promise<Map<string, string>> {
      if (!ids.length) return new Map()
      const { rows } = await db.execute(`SELECT id, public_url FROM media_assets WHERE id IN (${ids.map(() => '?').join(', ')})`, ids)
      return new Map(rows.map((r) => [String(r.id), String(r.public_url)]))
    },

    /** Step 1: a short-lived URL the browser uploads to directly. */
    async presign(input: { filename: string; mimeType: string; size: number }): Promise<UploadTicket> {
      const extension = ALLOWED[input.mimeType]
      if (!extension) throw badRequest(`Files of type "${input.mimeType || 'unknown'}" are not allowed`)
      if (input.size > MAX_UPLOAD_BYTES) throw new AppError(413, 'too_large', 'Files can be at most 100 MB')
      const id = randomUUID()
      const [stem] = splitName(input.filename)
      const now = new Date()
      const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}/${stem}.${extension}`
      return { id, key, url: await storage.uploadUrl(key, input.mimeType, input.size), headers: { 'content-type': input.mimeType } }
    },

    /** Step 2: records the asset, using the size and type storage reports rather than the browser's. */
    async complete(input: { key: string; meta?: AssetMeta }): Promise<Asset> {
      if (!KEY.test(input.key)) throw badRequest('Invalid file key')
      const object = await storage.head(input.key)
      if (!object) throw badRequest('The upload did not finish')
      const id = input.key.split('/')[2]
      await db.execute(
        `INSERT INTO media_assets (id, storage_key, public_url, mime_type, size_bytes, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET size_bytes = excluded.size_bytes`,
        [id, input.key, storage.publicUrl(input.key), object.mimeType, object.size, JSON.stringify(input.meta ?? {}), Date.now()])
      return get(id)
    },

    async list(options: MediaQuery = {}) {
      const where: string[] = []
      const args: unknown[] = []
      for (const word of options.search?.trim().split(/\s+/).filter(Boolean).slice(0, 8) ?? []) {
        const texts = ['storage_key', ...['filename', 'title', 'alt', 'description', 'credit', 'tags'].map(field)]
        where.push(`(${texts.map((t) => `${t} LIKE ? ESCAPE '\\'`).join(' OR ')})`)
        const pattern = `%${word.replace(/[\\%_]/g, '\\$&')}%`
        args.push(...texts.map(() => pattern))
      }
      if (options.kind) where.push(KINDS[options.kind])
      if (options.show) where.push(SHOW[options.show])
      if (options.shape) where.push(`${field('width')} ${SHAPES[options.shape]} ${field('height')}`)
      if (options.tag) {
        where.push(`EXISTS (SELECT 1 FROM json_each(${TAGS}) WHERE value = ?)`)
        args.push(options.tag)
      }
      const condition = where.length ? `WHERE ${where.join(' AND ')}` : ''
      const [items, count] = await Promise.all([
        db.execute(`SELECT * FROM media_assets ${condition} ORDER BY ${ORDERS[options.order ?? 'newest']}, id LIMIT ? OFFSET ?`, [...args, Math.min(Math.max(options.limit || 48, 1), MAX_LISTED), Math.max(options.offset || 0, 0)]),
        db.execute(`SELECT count(*) AS total FROM media_assets ${condition}`, args),
      ])
      return { items: items.rows.map(toAsset), total: Number(count.rows[0].total) }
    },

    /** Changes the texts and tags of a file. An empty text is removed. */
    async update(id: string, changes: AssetDetails): Promise<Asset> {
      const patch = Object.fromEntries(Object.entries(changes).map(([name, value]) => [name, Array.isArray(value) ? tidyTags(value) : value?.trim() || null]))
      // In one statement, so that two people who change different texts both keep theirs.
      await db.execute(`UPDATE media_assets SET meta_json = json_patch(coalesce(meta_json, '{}'), ?) WHERE id = ?`, [JSON.stringify(patch), id])
      return get(id)
    },

    /** All tags, with how many files have them. */
    async tags(): Promise<{ tag: string; count: number }[]> {
      const { rows } = await db.execute(`SELECT value AS tag, count(*) AS total FROM media_assets, json_each(${TAGS}) GROUP BY value ORDER BY value COLLATE NOCASE`)
      return rows.map((r) => ({ tag: String(r.tag), count: Number(r.total) }))
    },
    async tagMany(ids: string[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }): Promise<void> {
      await db.execute(
        `UPDATE media_assets SET meta_json = json_set(coalesce(meta_json, '{}'), '$.tags', (SELECT json_group_array(value) FROM (
           SELECT value FROM json_each(${TAGS}) WHERE value NOT IN (SELECT value FROM json_each(?)) UNION SELECT value FROM json_each(?) ORDER BY value)))
         WHERE id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(remove), JSON.stringify(tidyTags(add)), JSON.stringify(ids)])
    },

    /** The ids of the documents that use a file, in their draft or on the website. */
    async usedBy(id: string): Promise<string[]> {
      const { rows } = await db.execute('SELECT DISTINCT source_id FROM doc_refs WHERE target_id = ? LIMIT 200', [id])
      return rows.map((r) => String(r.source_id))
    },

    /** Deletes what no document uses, and says which files had to stay. */
    async removeMany(ids: string[]): Promise<{ removed: string[]; used: string[] }> {
      const removed: string[] = []
      const used: string[] = []
      for (const { id } of await getMany(ids)) {
        try { await this.remove(id); removed.push(id) } catch (error) {
          if (!(error instanceof AppError) || error.status === 500) throw error
          if (error.code === 'referenced') used.push(id)
        }
      }
      return { removed, used }
    },

    /** Stores a file under a fixed id, for importers. An existing file is only replaced by a larger one: the original instead of a compressed copy. */
    async importAsset(input: { id: string; filename: string; mimeType: string; size: number; meta?: AssetMeta; createdAt?: number; open: () => Promise<Readable> }): Promise<'created' | 'exists'> {
      const { rows: [existing] } = await db.execute('SELECT storage_key, size_bytes FROM media_assets WHERE id = ?', [input.id])
      if (existing && Number(existing.size_bytes) >= input.size) return 'exists'
      const created = new Date(input.createdAt ?? Date.now())
      const [stem, extension] = splitName(input.filename)
      const key = existing ? String(existing.storage_key) : `${created.getUTCFullYear()}/${String(created.getUTCMonth() + 1).padStart(2, '0')}/${uuidFor(input.id)}/${stem}.${ALLOWED[input.mimeType] ?? (extension || 'bin')}`
      // A file without its record is left from an import that was interrupted.
      if ((await storage.head(key))?.size !== input.size) {
        await storage.delete(key)
        await storage.write(key, await input.open(), { mimeType: ALLOWED[input.mimeType] ? input.mimeType : 'application/octet-stream', size: input.size })
      }
      await db.execute(
        `INSERT INTO media_assets (id, storage_key, public_url, mime_type, size_bytes, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET size_bytes = excluded.size_bytes`,
        [input.id, key, storage.publicUrl(key), input.mimeType, input.size, JSON.stringify({ filename: input.filename, ...input.meta }), created.getTime()])
      return 'created'
    },

    async remove(id: string): Promise<void> {
      const asset = await get(id)
      const { rowsAffected } = await db.execute(
        'DELETE FROM media_assets WHERE id = ? AND NOT EXISTS (SELECT 1 FROM doc_refs WHERE target_id = ?)', [id, id])
      if (!rowsAffected) throw conflict('referenced', 'This file is still used in a document')
      // The row is gone, so a failure here only leaves an unused object behind.
      await storage.delete(asset.key).catch((error) => log.error('media.orphaned', { key: asset.key, error }))
    },
  }
}
export type MediaStore = ReturnType<typeof createMediaStore>
