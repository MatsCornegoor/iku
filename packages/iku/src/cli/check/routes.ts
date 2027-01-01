/** Where documents live on the site, and what their links lead to. */
import { pathFor, type ResolvedConfig, slugOf } from '../../core/config.js'
import type { DocumentRecord, Json } from '../../core/content-store.js'
import { indexOfSegment, isObject, type Path, pathToString } from '../../core/paths.js'
import { validateDocument } from '../../core/schema/index.js'
import type { ContentCms } from '../content/target.js'
import { inParallel, type Problem } from './problem.js'

export interface Page { id: string; type: string; path: string; /** The publish date is in the future, so a site may still hide it. */ later: boolean }
/** An address in content that is not the page of a document. It can still be a page of the site itself. */
export interface ContentLink { where: string; path: string }
export interface Routes {
  problems: Problem[]; pages: Page[]; links: ContentLink[]
  /** Addresses of documents that are not published, with their id. */
  drafts: Map<string, string>
  /** The ids of everything that is published. */
  published: Set<string>
  /** Links to drafts that were reported. */
  reported: Set<string>
}

/** A path as people read it: `sections[0].button`. */
export const readablePath = (document: Json, path: Path): string => {
  let at: any = document
  return pathToString(path.map((step) => {
    const index = isObject(step) && Array.isArray(at) ? indexOfSegment(at, step) : step
    at = at?.[index as number]
    return index === -1 ? step : index
  }))
}
export const placeOf = (d: { id: string; type: string }, path = '') => `${d.id} (${d.type})${path ? `  ${path}` : ''}`
/** One way to write an address, to compare them. */
export const tidyPath = (path: string) => {
  const clean = path.split(/[?#]/)[0].replace(/(?<=.)\/+$/, '')
  try { return decodeURIComponent(clean) } catch { return clean }
}

export async function checkRoutes(config: ResolvedConfig, documents: DocumentRecord[], siteUrl?: string): Promise<Routes> {
  const { routes, schema } = config
  const problems: Problem[] = []
  const add = (where: string | undefined, message: string, fix: string) => problems.push({ level: 'error', check: 'routes', where, message, fix })
  const known = schema.documentTypes.map((t) => t.name)
  for (const [type, prefix] of Object.entries(routes)) {
    const found = schema.getDocument(type)
    if (!found) add('routes in the config', `There is no document type "${type}"`, `Use one of ${known.map((n) => `"${n}"`).join(', ')}, or remove it from routes`)
    else if (!found.fields.some((f) => f.name === 'slug')) add('routes in the config', `Documents of type "${type}" have no address, because the type has no field "slug"`, `Add defineField({ name: 'slug', type: 'slug' }) to "${type}", or remove it from routes`)
    if (/^\/|\/$/.test(prefix)) add('routes in the config', `The prefix "${prefix}" of "${type}" starts or ends with a slash, which gives wrong addresses`, `Write "${prefix.replace(/^\/+|\/+$/g, '')}"`)
  }

  const pages: Page[] = []
  const taken = new Map<string, DocumentRecord>()
  const drafts = new Map<string, string>()
  const published = documents.filter((d) => d.published)
  for (const d of published) {
    // A wrong prefix was reported above. Documents with a dot in their id are never public.
    if (routes[d.type] === undefined || /^\/|\/$/.test(routes[d.type]) || d.id.includes('.') || !schema.getDocument(d.type)?.fields.some((f) => f.name === 'slug')) continue
    const slug = slugOf(d.published!)
    const path = pathFor(config, d.published!)
    if (!slug || !path) { add(placeOf(d, 'slug'), 'This document is published, but has no address, because its slug is empty', 'Fill in the slug and publish it again'); continue }
    if (/^\/|\/$|\/\//.test(slug)) { add(placeOf(d, 'slug'), `The slug "${slug}" has a slash too many, which gives a wrong address`, `Use "${slug.split('/').filter(Boolean).join('/') || 'home'}"${/^\/+$/.test(slug) ? ' for the front page' : ''}`); continue }
    const other = taken.get(path)
    if (other) { add(placeOf(d, 'slug'), `The address ${path} is also that of ${placeOf(other)}, so only one of them can be seen`, 'Give one of them another slug'); continue }
    taken.set(path, d)
    const later = Object.entries(d.published!).some(([name, value]) => /publi|release/i.test(name) && typeof value === 'string' && Date.parse(value) > Date.now())
    pages.push({ id: d.id, type: d.type, path, later })
  }
  for (const d of documents) {
    const path = pathFor(config, d.draft)
    if (path && !d.published) drafts.set(tidyPath(path), d.id)
  }

  const links: ContentLink[] = []
  const reported = new Set<string>()
  const addresses = new Set([...taken.keys()].map(tidyPath))
  let origin: string | undefined
  try { origin = siteUrl && new URL(siteUrl).origin } catch { /* not an address */ }
  for (const d of published) {
    for (const { path, value } of (await validateDocument(schema, d.published!)).urls) {
      const address = origin && (value === origin || value.startsWith(`${origin}/`)) ? value.slice(origin.length) || '/' : value
      if (!/^\/(?!\/)/.test(address) || addresses.has(tidyPath(address))) continue
      const where = placeOf(d, readablePath(d.published!, path))
      const draft = drafts.get(tidyPath(address))
      if (draft) reported.add(tidyPath(address))
      if (draft) add(where, `This links to ${address}, the address of "${draft}", which is not published`, `Publish "${draft}", or change the link`)
      else links.push({ where, path: address })
    }
  }
  return { problems, pages, links, drafts, published: new Set(published.map((d) => d.id)), reported }
}

/** Weak references may lead nowhere, but visitors then mostly see nothing. Other references are checked with the content. */
export async function weakToDrafts({ db }: Pick<ContentCms, 'db'>): Promise<Problem[]> {
  const { rows } = await db.execute(
    `SELECT r.source_id, s.doc_type, r.field_path, r.target_id FROM doc_refs r JOIN documents s ON s.id = r.source_id JOIN documents t ON t.id = r.target_id
     WHERE r.weak = 1 AND r.in_published = 1 AND t.published_json IS NULL LIMIT 20`)
  return rows.map((r) => ({ level: 'warning', check: 'routes', where: placeOf({ id: String(r.source_id), type: String(r.doc_type) }, String(r.field_path)), message: `This refers to "${r.target_id}", which is not published`, fix: `Publish "${r.target_id}", or remove the reference` }))
}

const MAX_FILES = 500
/** Whether the files that published documents use are really there. */
export async function checkMedia({ db, media }: Pick<ContentCms, 'db' | 'media'>): Promise<{ problems: Problem[]; files: number; skipped: number; /** Addresses of what is missing. */ missing: string[] }> {
  const { rows } = await db.execute(
    `SELECT u.*, d.doc_type FROM (SELECT a.storage_key, a.public_url, min(r.source_id) AS source_id, count(DISTINCT r.source_id) AS uses
       FROM media_assets a JOIN doc_refs r ON r.target_id = a.id AND r.in_published = 1 GROUP BY a.id) u JOIN documents d ON d.id = u.source_id ORDER BY u.storage_key`)
  const problems: Problem[] = []
  const missing: string[] = []
  await inParallel(rows.slice(0, MAX_FILES), 6, async (r) => {
    if (await media.storage.head(String(r.storage_key))) return
    const others = Number(r.uses) - 1
    missing.push(String(r.public_url))
    problems.push({
      level: 'error', check: 'setup', where: `${placeOf({ id: String(r.source_id), type: String(r.doc_type) })}${others ? ` and ${others} more` : ''}`,
      message: `The file ${r.storage_key} is not in the ${media.storage.name === 'local' ? 'media folder' : 'bucket'}, so this image or file does not load`,
      fix: 'Put the file back, or choose another one in the studio. Is MEDIA_DIR or S3_* the storage of this database?',
    })
  })
  return { problems, files: Math.min(rows.length, MAX_FILES), skipped: Math.max(0, rows.length - MAX_FILES), missing }
}
