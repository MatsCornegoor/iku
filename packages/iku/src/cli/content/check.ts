/** Compares a folder with the database, and decides what to do. Only reads. */
import { isDeepStrictEqual } from 'node:util'
import { slugOf } from '../../core/config.js'
import { APPLIED, type DocumentRecord, type Json } from '../../core/content-store.js'
import { type CurrentUser, validateDocument } from '../../core/schema/index.js'
import { groupOf, isTranslated, type Translations } from '../../core/translations.js'
import type { Cms } from '../../server/cms.js'
import { meant } from './advice.js'
import type { ContentCms } from './target.js'
import type { ContentFile, ContentFolder, ContentProblem, FolderDocument } from './types.js'

export interface ContentOptions { publish?: boolean; /** Also overwrite what was changed outside the folder. */ replace?: boolean }
export interface PlannedDocument {
  id: string; type: string; file: string
  /** `skip` is for documents that someone changed outside the folder. */
  action: 'create' | 'update' | 'none' | 'skip'
  publish: boolean
  reason?: string
}
export interface ContentPlan {
  documents: PlannedDocument[]; uploads: ContentFile[]; errors: ContentProblem[]; warnings: ContentProblem[]
  /** What `writeContent` needs. */
  changes: Parameters<Cms['content']['applyAll']>[0]; texts: { id: string; alt: string }[]
}

/** `rev` is the one in the database, which may not change before the plan is carried out. */
type Plan = PlannedDocument & { rev: string | null }
/** What the steps of `checkContent` share. They add what they find to `errors` and `warnings`. */
interface Check {
  cms: ContentCms; errors: ContentProblem[]; warnings: ContentProblem[]
  documents: FolderDocument[]
  /** The documents in the folder, by their id. */
  own: Map<string, FolderDocument>
  /** What the database has for them, and for what they refer to outside the folder. */
  stored: Map<string, DocumentRecord>
  plans: Map<string, Plan>
  /** Files that are in the library already, by their id. */
  assets: Map<string, Awaited<ReturnType<Cms['media']['getMany']>>[number]>
}

/** As strict as for an admin, who sees every field. */
const ADMIN: CurrentUser = { id: '', email: '', name: 'Command line', role: 'admin' }

const problem = (d: FolderDocument, path: string, message: string, fix?: string): ContentProblem =>
  ({ file: d.file, document: d.id, path: path || undefined, message, fix })

const typeOf = ({ own, stored }: Check, id: string) => own.get(id)?.type ?? stored.get(id)?.type
const isOnline = ({ plans, stored }: Check, id: string) => !!plans.get(id)?.publish || stored.get(id)?.status === 'published'

/** Compares a folder with the database and decides what to do, without changing anything. Nothing may be written when there are errors. */
export async function checkContent(
  cms: ContentCms, folder: ContentFolder, { publish = false, replace = false }: ContentOptions = {},
): Promise<ContentPlan> {
  const { documents, files } = folder
  const errors = [...folder.errors]
  const warnings = [...folder.warnings]
  const own = new Map(documents.map((d) => [d.id, d]))
  const existing = await cms.content.getMany(documents.map((d) => d.id))
  const plans = await planDocuments(cms, documents, existing, { publish, replace }, errors)

  const mentioned = documents.flatMap(({ references, content: { translationGroup } }) =>
    [...references.map((r) => r.id), ...(translationGroup ? [String(translationGroup)] : [])])
  const others = await cms.content.getMany([...new Set(mentioned)].filter((id) => !own.has(id)))
  const assets = await cms.media.getMany([...new Set(documents.flatMap((d) => d.assets.map((a) => a.id)))])
  const check: Check = {
    cms, errors, warnings, documents, own, stored: new Map([...existing, ...others]),
    plans: new Map(plans.map((p) => [p.id, p])), assets: new Map(assets.map((a) => [a.id, a])),
  }
  checkReferences(check)
  checkAssets(check)
  for (const d of documents) if (check.plans.get(d.id)!.action !== 'skip') await checkDocument(check, d)
  await checkSlugs(check)
  if (cms.config.translations) await checkTranslations(check, cms.config.translations)
  const texts = changedTexts(check, files, replace)

  // Per document, as the checks above go through all of them one by one.
  const place = new Map(documents.map((d, i) => [d.id, i + 1]))
  const placeOf = (p: ContentProblem) => place.get(p.document ?? '') ?? 0
  for (const list of [errors, warnings]) list.sort((a, b) => placeOf(a) - placeOf(b))

  const active = plans.filter((p) => p.publish || p.action === 'create' || p.action === 'update')
  const needed = new Set(active.flatMap((p) => own.get(p.id)!.assets.filter((a) => a.own && !check.assets.has(a.id)).map((a) => a.id)))
  return {
    documents: plans.map(({ rev: _rev, ...p }) => p), uploads: [...files.values()].filter((f) => needed.has(f.id)), errors, warnings,
    changes: active.map((p) => ({ id: p.id, draft: own.get(p.id)!.content, rev: p.rev, write: p.action !== 'none', publish: p.publish })),
    texts: [...texts].map(([id, alt]) => ({ id, alt })),
  }
}

/** The last version of each document in the history, of those for which `condition` is true. */
async function lastVersions({ db }: ContentCms, documents: FolderDocument[], condition: string) {
  const { rows } = await db.execute(
    `SELECT document_id, kind, content_json FROM document_versions WHERE id IN (
       SELECT max(id) FROM document_versions WHERE document_id IN (SELECT value FROM json_each(?)) AND ${condition} GROUP BY document_id)`,
    [JSON.stringify(documents.map((d) => d.id))])
  return new Map(rows.map((r) => [String(r.document_id), r]))
}

/** What to do with each document. One that someone changed outside the folder is left alone, unless it may be replaced. */
async function planDocuments(
  cms: ContentCms, documents: FolderDocument[], existing: Map<string, DocumentRecord>, { publish, replace }: ContentOptions, errors: ContentProblem[],
): Promise<Plan[]> {
  const { translations, history } = cms.config
  const inLanguage = (content: Json): Json =>
    (isTranslated(translations, content._type) && typeof content.language !== 'string' ? { ...content, language: translations!.defaultLanguage } : content)
  /**
   * Whether the draft is still what this command wrote. Any change gives a document another `rev`. Publishing in the
   * studio does that too, so then the version in the history that this command made is compared with the draft.
   */
  const [applied, latest] = await Promise.all([lastVersions(cms, documents, `rev LIKE '${APPLIED}%'`), lastVersions(cms, documents, '1')])
  const reasonOr = (reason: string, unseen: string) => (history ? reason : `${unseen}, which cannot be seen without a history`)

  return documents.map((d): Plan => {
    const now = existing.get(d.id)
    const plan = { id: d.id, type: d.type, file: d.file, publish: !!publish, rev: now?.rev ?? null }
    if (!now) return { ...plan, action: 'create' }
    if (now.type !== d.type) {
      const fix = 'Use another _id. The type of a document cannot be changed'
      errors.push(problem(d, '_type', `"${d.id}" already exists, as a document of type "${now.type}"`, fix))
      return { ...plan, action: 'skip', publish: false }
    }
    const leaveAlone = (reason: string): Plan => ({ ...plan, action: 'skip', publish: false, reason })
    const draft = inLanguage(now.draft)
    const mine = now.rev.startsWith(APPLIED)
    if (isDeepStrictEqual(draft, d.content)) {
      const offline = publish && !replace && now.status === 'draft' && !mine && (!history || latest.get(d.id)?.kind === 'unpublished')
      if (offline) return leaveAlone(reasonOr('was taken offline in the studio', 'may have been taken offline in the studio'))
      return { ...plan, action: 'none', publish: plan.publish && (now.status === 'draft' || now.hasChanges) }
    }
    const version = applied.get(d.id)
    const unchanged = mine || (version && isDeepStrictEqual(inLanguage(JSON.parse(String(version.content_json))), draft))
    if (replace || unchanged) return { ...plan, action: 'update' }
    if (version) return leaveAlone('was changed in the studio since the last time')
    return leaveAlone(reasonOr('already exists, and was not made from this folder', 'may have been changed in the studio'))
  })
}

/** What documents refer to has to exist, and to be of the right type. */
function checkReferences(check: Check) {
  const { documents, own, errors, warnings } = check
  for (const d of documents) for (const { id, path, to, weak } of d.references) {
    const type = typeOf(check, id)
    if (type && to.includes(type)) continue
    d.failed.push(path)
    if (type) {
      const message = `"${id}" is a document of type "${type}", which cannot be used here`
      errors.push(problem(d, path, message, `Refer to a document of type ${to.join(' or ')}`))
    } else {
      const fix = `${meant(id, [...own.keys()])}Use the _id of a document in this folder or in the database`
      const list = weak ? warnings : errors
      list.push(problem(d, path, `There is no document with the _id "${id}"`, fix))
    }
  }
}

/** Files that documents take from the library, by their id. */
function checkAssets({ documents, assets, errors }: Check) {
  for (const d of documents) for (const { id, path, image, own } of d.assets) {
    if (own) continue
    const found = assets.get(id)
    if (!found) {
      const fix = 'Write the path of a file in this folder, such as "./images/bread.jpg"'
      errors.push(problem(d, path, `There is no file with the id "${id}" in the media library`, fix))
    } else if (image && !found.mimeType.startsWith('image/')) errors.push(problem(d, path, `"${id}" is a file of type ${found.mimeType}`, 'Use an image'))
  }
}

/** The validation in the content model, and for a document that goes online also the plugins and what it refers to. */
async function checkDocument(check: Check, d: FolderDocument) {
  const { cms, plans, stored, errors, warnings } = check
  const { publish } = plans.get(d.id)!
  const { markers, references } = await validateDocument(cms.config.schema, d.content, ADMIN)
  for (const marker of markers) {
    const { path, markdown } = d.locate(marker.path)
    // Something that was left out because it is wrong is not missing as well.
    if (!markdown && d.failed.some((f) => f === path || (f && path && (f.startsWith(path) || path.startsWith(f))))) continue
    const isError = marker.level === 'error'
    const message = `${marker.message}${markdown ? ` (at "${markdown.slice(0, 60)}")` : ''}`
    const fix = marker.message === 'Required'
      ? 'Fill this in: a document needs it before it can be published'
      : 'Change it to what the validation in the content model asks. A document cannot be published before that'
    if (isError && publish) errors.push(problem(d, path, message, fix))
    else warnings.push(problem(d, path, message, isError ? fix : undefined))
  }
  if (!publish) return

  const previous = stored.get(d.id)?.published ?? null
  const stopped = await cms.content.events?.before({ id: d.id, type: d.type, document: d.content, previous })
  if (stopped) errors.push(problem(d, '', stopped, 'A plugin of this site stops it. Change what it asks for'))
  for (const { id, path, asset, weak } of references) {
    if (asset || weak || id === d.id || !typeOf(check, id) || isOnline(check, id)) continue
    const reason = plans.get(id)?.reason
    const message = `"${id}" is not published${reason ? `, and is left alone because it ${reason}` : ''}`
    const fix = `Publish it in the studio first, or ${reason ? 'use --replace to overwrite it' : 'add it to this folder'}`
    errors.push(problem(d, d.locate(path).path, message, fix))
  }
}

/** Two pages cannot have the same address. */
async function checkSlugs({ cms, documents, plans, errors, warnings }: Check) {
  /** The same for documents that cannot have the same slug. */
  const keyOf = (type: string, content: Json) => {
    const slug = slugOf(content)
    const unique = cms.config.schema.getDocument(type)?.fields.find((f) => f.name === 'slug')?.type.options.unique
    return slug && unique !== false ? JSON.stringify([type, slug, unique ? content[unique] ?? null : null]) : undefined
  }
  const taken = new Map<string, string>()
  const slugs = documents.flatMap((d) => slugOf(d.content) ?? [])
  const sql = 'SELECT id FROM documents WHERE published_slug IN (SELECT value FROM json_each(?))'
  const { rows } = await cms.db.execute(sql, [JSON.stringify(slugs)])
  for (const { id, type, published } of (await cms.content.getMany(rows.map((r) => String(r.id)))).values()) {
    const key = !plans.get(id)?.publish && keyOf(type, published!)
    if (key) taken.set(key, id)
  }
  for (const d of documents) {
    const { action, publish } = plans.get(d.id)!
    const key = action !== 'skip' && keyOf(d.type, d.content)
    if (!key) continue
    const other = taken.get(key)
    if (!other || other === d.id) { taken.set(key, d.id); continue }
    const message = `"${slugOf(d.content)}" is already the slug of the ${d.type} "${other}"`
    const list = publish ? errors : warnings
    list.push(problem(d, 'slug', message, 'Use another slug: two published documents cannot share one'))
  }
}

/** One document per language in a group, which has the id of the first one. */
async function checkTranslations(check: Check, translations: Translations) {
  const { cms, documents, own, plans, errors } = check
  const translated = documents.filter((d) => isTranslated(translations, d.type))
  const groups = new Set(translated.map((d) => groupOf(d.id, d.content)))
  const group = `coalesce(json_extract(draft_json, '$.translationGroup'), id)`
  const { rows } = await cms.db.execute(
    `SELECT id, json_extract(draft_json, '$.language') AS language, ${group} AS grp FROM documents
     WHERE doc_type IN (SELECT value FROM json_each(?)) AND ${group} IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(translations.types), JSON.stringify([...groups])])
  const known = new Set(rows.map((r) => String(r.grp)))
  const keyOf = (group: unknown, language: unknown) => JSON.stringify([group, language ?? translations.defaultLanguage])
  const staying = rows.filter((r) => !own.has(String(r.id)) || plans.get(String(r.id))!.action === 'skip')
  const taken = new Map(staying.map((r) => [keyOf(r.grp, r.language), String(r.id)]))
  for (const d of translated) {
    const wrong = problemOfGroup(check, d, known, translated)
    if (wrong) { errors.push(problem(d, 'translationGroup', ...wrong)); continue }
    if (plans.get(d.id)!.action === 'skip' || d.failed.includes('language')) continue
    const { translationGroup, language } = d.content
    const key = keyOf(translationGroup ?? d.id, language)
    const other = taken.get(key)
    if (!other || other === d.id) { taken.set(key, d.id); continue }
    const fix = `Use another language, or the _id "${other}" to change that one`
    errors.push(problem(d, 'language', `"${other}" is already the version in "${language}"`, fix))
  }
}

/** Why a document cannot be a translation of what its `translationGroup` says. `known` are the groups in the database. */
function problemOfGroup(
  { own, stored }: Check, d: FolderDocument, known: Set<string>, translated: FolderDocument[],
): [message: string, fix: string] | undefined {
  const group = d.content.translationGroup as string | undefined
  if (group === undefined) return
  const first = own.get(group)?.content ?? stored.get(group)?.draft
  if (group === d.id) return ['A document cannot be a translation of itself', 'Leave it out in the first language, and use its _id in the others']
  if (!first && !known.has(group)) {
    const fix = `${meant(group, translated.map((t) => t.id))}Use the _id of the document in the first language`
    return [`There is no document with the _id "${group}"`, fix]
  }
  if (first && first._type !== d.type) return [`"${group}" is a document of type "${first._type}"`, `Use the _id of a document of type "${d.type}"`]
  if (first?.translationGroup) {
    return [`"${group}" is a translation itself`, `Use "${first.translationGroup}", the _id of the document in the first language`]
  }
}

/** Texts that belong to a file, by its id, unless someone wrote another one in the library. */
function changedTexts({ documents, plans, assets, warnings }: Check, files: ContentFolder['files'], replace: boolean): Map<string, string> {
  const texts = new Map<string, string>()
  const fix = 'This field has no "alt" of its own, so an image has one text everywhere. Change it in the media library, or use --replace'
  for (const d of documents) for (const { asset, alt, path } of plans.get(d.id)!.action === 'skip' ? [] : d.texts) {
    const stored = assets.get(asset)
    const current = texts.get(asset) ?? stored?.meta.alt ?? (stored ? undefined : files.get(asset)?.alt)
    if (current === alt) continue
    if (current === undefined || (replace && !texts.has(asset))) { texts.set(asset, alt); continue }
    const message = `This image already has another alternative text in the media library ("${current.slice(0, 60)}"), which is left alone`
    warnings.push(problem(d, path, message, fix))
  }
  return texts
}
