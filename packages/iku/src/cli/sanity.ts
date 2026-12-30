import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, realpathSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import type { ResolvedConfig } from '../core/config.js'
import { type ImportedDocument, type Json } from '../core/content-store.js'
import { MAX_UPLOAD_BYTES, mimeForKey } from '../core/media-store.js'
import { isObject, type Path } from '../core/paths.js'
import { memberOf, type SchemaType, validateDocument } from '../core/schema/index.js'
import type { Cms } from '../server/cms.js'

/** An export made with `sanity dataset export`, or a dataset to read over the network. Never written to. */
export type SanitySource = { file: string } | { project: string; dataset: string; token?: string }
export interface SanityAsset { id: string; filename: string; mimeType: string; size?: number; meta: { width?: number; height?: number; alt?: string }; createdAt?: number; from: { file: string } | { url: string } }
export interface SanityData { documents: ImportedDocument[]; assets: SanityAsset[]; skipped: Record<string, number> }
export interface SanityOptions { types?: string[]; skipTypes?: string[]; /** Turn the links of Sanity's translation plugin into ours. */ linkTranslations?: boolean }

const API_VERSION = 'v2021-06-07'
const SYSTEM_FIELDS = new Set(['_id', '_rev', '_createdAt', '_updatedAt', '_system'])
const isAssetDocument = (type: string) => type === 'sanity.imageAsset' || type === 'sanity.fileAsset'

/** Reads everything into memory: documents are small, and files are only opened when they are copied. */
export async function readSanity(source: SanitySource, options: SanityOptions = {}): Promise<SanityData & { cleanup: () => Promise<void> }> {
  if ('project' in source) return { ...(await collect(await remoteLines(source), undefined, options)), cleanup: async () => {} }

  let path = resolve(source.file)
  let temporary: string | undefined
  const cleanup = async () => { if (temporary) await rm(temporary, { recursive: true, force: true }) }
  try {
    if (/\.(tar\.gz|tgz)$/.test(path)) {
      temporary = await mkdtemp(join(tmpdir(), 'iku-sanity-'))
      await stat(path)
      await promisify(execFile)('tar', ['-xzf', path, '-C', temporary])
      await refuseLinks(temporary)
      path = temporary
    }
    const data = await findData(path)
    const lines = createInterface({ input: createReadStream(data), crlfDelay: Infinity })
    return { ...(await collect(lines, dirname(data), options)), cleanup }
  } catch (error) {
    await cleanup()
    throw error
  }
}

/** An export holds files and folders only. A link could point at private files elsewhere on this computer. */
async function refuseLinks(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() && !entry.isDirectory()) throw new Error(`The export contains a link, which a Sanity export never does: ${entry.name}`)
  }
}

async function findData(path: string): Promise<string> {
  if ((await stat(path)).isFile()) return path
  for (const directory of [path, ...(await readdir(path, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => join(path, d.name))]) {
    const file = (await readdir(directory)).find((f) => f.endsWith('.ndjson'))
    if (file) return join(directory, file)
  }
  throw new Error('No .ndjson file found. Use a file made with "sanity dataset export"')
}

async function remoteLines({ project, dataset, token }: { project: string; dataset: string; token?: string }): Promise<AsyncIterable<string>> {
  if (!/^[a-z0-9-]+$/.test(project) || !/^~?[a-z0-9_-]+$/.test(dataset)) throw new Error('Not a valid Sanity project id or dataset name')
  const response = await fetch(`https://${project}.api.sanity.io/${API_VERSION}/data/export/${dataset}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  if (!response.ok) {
    const hint = response.status === 401 || response.status === 403 ? '. Set SANITY_TOKEN to a token with read access' : response.status === 404 ? '. Check the project id and dataset' : ''
    throw new Error(`Sanity answered with status ${response.status}${hint}`)
  }
  return createInterface({ input: Readable.fromWeb(response.body as any), crlfDelay: Infinity })
}

/** What editors wrote about a file, under our names. */
const textsOf = ({ title, altText, description, creditLine }: Json) => Object.fromEntries(Object.entries({ title, alt: altText, description, credit: creditLine }).filter(([, v]) => typeof v === 'string' && v))

async function collect(lines: AsyncIterable<string>, directory: string | undefined, { types, skipTypes, linkTranslations }: SanityOptions): Promise<SanityData> {
  const raw: Json[] = []
  const assetDocuments: Json[] = []
  const skipped: Record<string, number> = {}
  /** Document id to the id of the first one in its group. */
  const groups = new Map<string, string>()
  const skip = (reason: string) => { skipped[reason] = (skipped[reason] ?? 0) + 1 }
  for await (const line of lines) {
    if (!line.trim()) continue
    const doc = JSON.parse(line)
    // The server reports a failure halfway as a last line in the stream.
    if (!doc._id && doc.error) throw new Error(`Sanity stopped the export: ${doc.error.description ?? doc.error.message ?? doc.error}`)
    if (!doc._id || !doc._type) skip('without an id or type')
    else if (isAssetDocument(doc._type)) assetDocuments.push(doc)
    else if (/^(sanity|system)\./.test(doc._type) || doc._id.startsWith('_.')) skip('internal to Sanity')
    else if (doc._id.startsWith('versions.')) skip('in an unpublished release')
    else if (linkTranslations && doc._type === 'translation.metadata') {
      const [first, ...others]: string[] = (doc.translations ?? []).flatMap((t: Json) => (typeof t?.value?._ref === 'string' ? [t.value._ref] : []))
      for (const id of others) groups.set(id, first)
      skip('that linked translations; the links are kept')
    }
    else if ((types && !types.includes(doc._type)) || skipTypes?.includes(doc._type)) skip(`of type "${doc._type}", as asked`)
    else raw.push(doc)
  }

  const assets = new Map<string, SanityAsset>()
  for (const doc of assetDocuments) {
    if (typeof doc.url !== 'string' || !doc.url.startsWith('https://')) { skip('files without an address'); continue }
    const { width, height } = doc.metadata?.dimensions ?? {}
    assets.set(doc._id, {
      id: doc._id, filename: doc.originalFilename ?? basename(new URL(doc.url).pathname), mimeType: doc.mimeType ?? mimeForKey(doc.url), size: doc.size,
      meta: { ...(width && { width, height }), ...textsOf(doc) }, createdAt: Date.parse(doc._createdAt) || undefined, from: { url: doc.url },
    })
  }
  const metadata: Record<string, Json> = directory ? JSON.parse(await readFile(join(directory, 'assets.json'), 'utf8').catch(() => '{}')) : {}
  /** Registers a file of an export and gives the id Sanity uses for it. */
  const register = (kind: string, address: string): string => {
    const name = basename(address)
    const [, hash, width, height] = name.match(/^([0-9a-f]{40})(?:-(\d+)x(\d+))?\.\w+$/) ?? []
    const id = hash ? `${kind}-${name.replace(/\.(\w+)$/, '-$1')}` : `${kind}-${createHash('sha1').update(address).digest('hex')}`
    if (!assets.has(id)) {
      const extra = metadata[`${kind}-${hash}`] ?? {}
      assets.set(id, {
        id, filename: extra.originalFilename ?? name, mimeType: extra.mimeType ?? mimeForKey(name),
        meta: { ...(width && { width: Number(width), height: Number(height) }), ...textsOf(extra) },
        from: address.startsWith('https://') ? { url: address } : { file: inside(directory!, address.replace(/^file:\/\/(\.\/)?/, '')) },
      })
    }
    return id
  }

  const used = new Set<string>()
  const clean = (value: any): any => {
    if (Array.isArray(value)) return value.map(clean)
    if (!isObject(value)) return value
    const { _sanityAsset, _strengthenOnPublish, ...rest } = value as Json
    // A reference to something unpublished was only weak until publishing. Here it can simply be strong.
    if (_strengthenOnPublish) delete rest._weak
    if (typeof _sanityAsset === 'string') {
      const [, kind, address] = _sanityAsset.match(/^(image|file)@(.+)$/) ?? []
      if (kind && (address.startsWith('https://') || directory)) rest.asset = { _type: 'reference', _ref: register(kind, address) }
    }
    if (isObject(rest.asset) && typeof rest.asset._ref === 'string') used.add(rest.asset._ref)
    return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, clean(v)]))
  }

  const pairs = new Map<string, { draft?: Json; published?: Json }>()
  for (const doc of raw) {
    const draft = doc._id.startsWith('drafts.')
    const id = draft ? doc._id.slice('drafts.'.length) : doc._id
    pairs.set(id, { ...pairs.get(id), [draft ? 'draft' : 'published']: doc })
  }
  const time = (doc: Json | undefined, key: string) => Date.parse(doc?.[key]) || undefined
  const documents = [...pairs].map(([id, { draft, published }]): ImportedDocument => {
    const group = groups.get(id)
    const content = (doc: Json) => ({ ...clean(Object.fromEntries(Object.entries(doc).filter(([k]) => !SYSTEM_FIELDS.has(k)))), ...(group && { translationGroup: group }) })
    const live = published ? content(published) : null
    const updatedAt = time(draft, '_updatedAt') ?? time(published, '_updatedAt') ?? Date.now()
    return { id, draft: draft ? content(draft) : live!, published: live, createdAt: time(published, '_createdAt') ?? time(draft, '_createdAt') ?? updatedAt, updatedAt, publishedAt: time(published, '_updatedAt') }
  })
  // Files nobody uses still belong in the media library, unless only some types were asked for.
  if (directory && !types) {
    for (const kind of ['image', 'file']) for (const name of await readdir(join(directory, `${kind}s`)).catch(() => [])) register(kind, `file://./${kind}s/${name}`)
  }
  return { documents, assets: [...assets.values()].filter((a) => !types || used.has(a.id)), skipped }
}

/** Paths come from the export, so they may not leave its folder. */
function inside(directory: string, path: string): string {
  const file = resolve(directory, path)
  const within = (root: string, path: string) => path.startsWith(root + sep)
  if (!within(resolve(directory), file) || (existsSync(file) && !within(realpathSync(directory), realpathSync(file)))) throw new Error(`The export refers to a file outside its own folder: ${path}`)
  return file
}

export interface SanityReport { types: Record<string, { published: number; drafts: number }>; unknownTypes: Record<string, number>; problems: { where: string; message: string; count: number; example: string }[]; unknownFields: { where: string; count: number }[] }

/** Compares the content with the schema, without touching a database. */
export async function checkSanity({ documents, assets }: SanityData, { schema }: ResolvedConfig): Promise<SanityReport> {
  const report: SanityReport = { types: {}, unknownTypes: {}, problems: [], unknownFields: [] }
  const problems = new Map<string, SanityReport['problems'][number]>()
  const fields = new Map<string, number>()
  const typeOf = new Map(documents.map((d) => [d.id, String(d.draft._type)]))
  const assetIds = new Set(assets.map((a) => a.id))
  const where = (type: string, path: Path) => [type, ...path.map((p) => (typeof p === 'string' ? p : '[]'))].join('.').replaceAll('.[]', '[]')

  for (const { id, draft, published } of documents) {
    const name = String(draft._type)
    const count = (report.types[name] ??= { published: 0, drafts: 0 })
    if (published) count.published++
    if (draft !== published) count.drafts++
    const type = schema.getDocument(name)
    if (!type) { report.unknownTypes[name] = (report.unknownTypes[name] ?? 0) + 1; continue }

    // An unfinished draft is allowed to have errors, so the live version is what counts.
    const content = published ?? draft
    const { markers, references } = await validateDocument(schema, content)
    const found = markers.filter((m) => m.level === 'error')
    for (const r of references) {
      if (r.asset ? !assetIds.has(r.id) : !r.weak && !typeOf.has(r.id)) found.push({ level: 'error', path: r.path, message: r.asset ? 'Refers to a file that is not in the export' : 'Refers to a document that is not in the export' })
    }
    for (const m of found) {
      const key = `${where(name, m.path)}\n${m.message}`
      const known = problems.get(key)
      if (known) known.count++
      else problems.set(key, { where: where(name, m.path), message: m.message, count: 1, example: id })
    }
    for (const path of new Set(extraFields(type, content).map((p) => where(name, p)))) fields.set(path, (fields.get(path) ?? 0) + 1)
  }
  report.problems = [...problems.values()].sort((a, b) => b.count - a.count)
  report.unknownFields = [...fields].map(([path, count]) => ({ where: path, count })).sort((a, b) => b.count - a.count)
  return report
}

/** Fields that hold content but do not exist in the schema, so nobody would see them in the studio. */
function extraFields(type: SchemaType, value: any, path: Path = []): Path[] {
  if (type.kind === 'array') return Array.isArray(value) ? value.flatMap((item, i) => { const member = memberOf(type, item); return member ? extraFields(member, item, [...path, i]) : [] }) : []
  if (!['document', 'object', 'image', 'file'].includes(type.kind) || !isObject(value)) return []
  const own = type.kind === 'image' || type.kind === 'file' ? ['asset', 'hotspot', 'crop', 'media'] : []
  return Object.entries(value).flatMap(([key, child]) => {
    if (key.startsWith('_') || own.includes(key)) return []
    const field = type.fields.find((f) => f.name === key)
    return field ? extraFields(field.type, child, [...path, key]) : [[...path, key]]
  })
}

export interface SanityResult { created: number; replaced: number; kept: number; files: number; existingFiles: number; /** Files that Sanity only gave a smaller version of. */ compressed: number; failed: string[] }

/** Copies files first, so documents never point at something that is not there yet. Safe to run again. */
export async function writeSanity(cms: Cms, data: SanityData, { replace = false, token, progress = (_: string) => {} }: { replace?: boolean; token?: string; progress?: (line: string) => void } = {}): Promise<SanityResult> {
  const result: SanityResult = { created: 0, replaced: 0, kept: 0, files: 0, existingFiles: 0, compressed: 0, failed: [] }
  const queue = [...data.assets]
  let done = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let asset = queue.shift(); asset; asset = queue.shift()) {
      try {
        const outcome = await copyAsset(cms, asset, token)
        if (outcome === 'exists') result.existingFiles++
        else result.files++
        if (outcome === 'compressed') result.compressed++
      } catch (error) { result.failed.push(`${asset.filename}: ${error instanceof Error ? error.message : error}`) }
      if (++done % 25 === 0 || done === data.assets.length) progress(`Files: ${done} of ${data.assets.length}`)
    }
  }))
  const written = await cms.content.importMany(data.documents, { replace })
  return { ...result, created: written.created.length, replaced: written.replaced.length, kept: written.skipped.length }
}

async function copyAsset(cms: Cms, asset: SanityAsset, token?: string): Promise<'created' | 'exists' | 'compressed'> {
  const { from, id, filename, mimeType, meta, createdAt } = asset
  const common = { id, filename, mimeType, meta, createdAt }
  if ('file' in from) {
    const { size } = await stat(from.file)
    if (size > MAX_UPLOAD_BYTES) throw new Error('larger than 100 MB')
    return cms.media.importAsset({ ...common, size, open: async () => createReadStream(from.file) })
  }
  if ((asset.size ?? 0) > MAX_UPLOAD_BYTES) throw new Error('larger than 100 MB')
  const { rows: [existing] } = await cms.db.execute('SELECT size_bytes FROM media_assets WHERE id = ?', [id])
  if (existing && (!token || Number(existing.size_bytes) >= (asset.size ?? 0))) return 'exists'
  const bytes = await download(from.url, token)
  const outcome = await cms.media.importAsset({ ...common, size: bytes.length, open: async () => Readable.from([bytes]) })
  return outcome === 'created' && bytes.length < (asset.size ?? 0) ? 'compressed' : outcome
}

/** Sanity compresses images for visitors. The original needs a token, which is sent to Sanity's own file server only. */
async function download(address: string, token?: string): Promise<Buffer> {
  const url = new URL(address)
  // An export could otherwise make this computer fetch any address, such as one inside your network.
  if (url.protocol !== 'https:' || url.hostname !== 'cdn.sanity.io') throw new Error(`not downloaded, because ${url.hostname} is not Sanity's file server`)
  const original = !!token
  if (original) url.searchParams.set('dlRaw', 'true')
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: original ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(120_000) })
      if (!response.ok) throw new Error(`download failed with status ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (attempt === 3) throw error
      await new Promise((r) => setTimeout(r, attempt * 500))
    }
  }
}

/** The report as lines of text. */
export function describeSanity({ assets, skipped }: SanityData, report: SanityReport): string[] {
  const total = Object.values(report.types).reduce((n, t) => n + t.published + t.drafts, 0)
  const list = <T>(title: string, items: T[], line: (item: T) => string) => (items.length ? ['', title, ...items.slice(0, 30).map((i) => `  ${line(i)}`), ...(items.length > 30 ? [`  … and ${items.length - 30} more`] : [])] : [])
  return [
    `Found ${total} documents and ${assets.length} files`,
    ...Object.entries(report.types).sort().map(([name, t]) => `  ${name.padEnd(24)}${t.published} published${t.drafts ? `, ${t.drafts} with a draft` : ''}`),
    ...list('Left out:', Object.entries(skipped), ([reason, n]) => `${n} ${reason}`),
    ...list('Types that are not in your schema (imported, but invisible in the studio):', Object.entries(report.unknownTypes), ([name, n]) => `${name} (${n})`),
    ...list('Fields that are not in your schema (kept, but invisible in the studio):', report.unknownFields, (f) => `${f.where} (${f.count})`),
    ...list('Content that does not pass your validation (imported; fix it before publishing again):', report.problems, (p) => `${p.where}: ${p.message} (${p.count}, for example ${p.example})`),
  ]
}
