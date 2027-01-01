/** Puts documents online and takes them offline, with everything that has to be right before that. */
import { randomUUID } from 'node:crypto'
import { slugOf } from '../config.js'
import { AppError } from '../errors.js'
import {
  assertMayPublish, assertMayRemove, type CurrentUser, type Marker, type Schema, validateDocument,
} from '../schema/index.js'
import type { Derived } from './derived.js'
import { idOf } from './drafts.js'
import type { Reader } from './read.js'
import type { DocumentRecord, Json, PublishEvents, Publishing, Setup, Statement, Who } from './types.js'

/** SQL that is true when another published document has the slug of this one. Null when that does not matter. */
export function slugTaken(schema: Schema, id: string, draft: Json): Statement | null {
  const slug = slugOf(draft)
  const unique = schema.getDocument(draft._type)?.fields.find((f) => f.name === 'slug')?.type.options.unique
  if (!slug || unique === false) return null
  const sameGroup = unique ? ' AND json_extract(o.published_json, ?) IS ?' : ''
  return {
    sql: `EXISTS (SELECT 1 FROM documents o WHERE o.doc_type = ? AND o.published_slug = ? AND o.id <> ?${sameGroup})`,
    args: [draft._type, slug, id, ...(unique ? [`$.${unique}`, draft[unique] ?? null] : [])],
  }
}

const invalid = (message: string, markers: Marker[]) => new AppError(422, 'validation_failed', message, { markers })

/** Before anything is written, so that it is all or nothing. */
export async function assertNotStopped(events: PublishEvents | undefined, list: Publishing[]) {
  for (const publishing of list) {
    const message = await events?.before(publishing)
    if (message) throw invalid(list.length > 1 ? `${publishing.id}: ${message}` : message, [{ level: 'error', path: [], message }])
  }
}

export function createPublisher(
  { db, schema, events }: Setup, { get, lostRace, assertNotReferenced }: Reader, { derivedStatements, recorded }: Derived,
) {
  /** Full check used before publishing: structure, rules, and whether reference targets exist and are live. */
  async function validate(id: string, document: Json, currentUser?: CurrentUser): Promise<Marker[]> {
    const { markers, references } = await validateDocument(schema, document, currentUser)
    const targets = [...new Set(references.map((r) => r.id))]
    if (!targets.length) return markers
    const marks = targets.map(() => '?').join(', ')
    const [docs, assets] = await Promise.all([
      db.execute(`SELECT id, doc_type, status FROM documents WHERE id IN (${marks})`, targets),
      db.execute(`SELECT id FROM media_assets WHERE id IN (${marks})`, targets),
    ])
    const docById = new Map(docs.rows.map((r) => [String(r.id), r]))
    const assetIds = new Set(assets.rows.map((r) => String(r.id)))
    for (const ref of references) {
      const fail = (message: string) => markers.push({ level: 'error', path: ref.path, message })
      if (ref.asset) {
        if (!assetIds.has(ref.id)) fail('This file no longer exists')
        continue
      }
      if (ref.weak || ref.id === id) continue
      const target = docById.get(ref.id)
      if (!target) fail('The referenced document no longer exists')
      else if (!ref.to.includes(String(target.doc_type))) fail(`Cannot reference a document of type "${target.doc_type}" here`)
      else if (target.status !== 'published') fail('The referenced document is not published yet')
    }
    return markers
  }

  async function publish(id: string, rev: string, currentUser?: CurrentUser): Promise<DocumentRecord> {
    const current = await get(id)
    if (current.rev !== rev) return lostRace(id)
    const root = schema.getDocument(current.type)
    if (root && currentUser) assertMayPublish(root, current.published, current.draft, currentUser)
    const markers = await validate(id, current.draft, currentUser)
    if (markers.some((m) => m.level === 'error')) throw invalid('Fix the errors in this document before publishing', markers)
    const publishing = { id, type: current.type, document: current.draft, previous: current.published, user: currentUser }
    await assertNotStopped(events, [publishing])
    const nextRev = randomUUID()
    const now = Date.now()
    const taken = slugTaken(schema, id, current.draft)
    const [updated] = await db.batch([
      {
        // The slug is checked in the same statement, so two documents cannot claim it at once.
        sql: `UPDATE documents SET published_json = draft_json, published_at = ?, rev = ? WHERE id = ? AND rev = ?${taken ? ` AND NOT ${taken.sql}` : ''}`,
        args: [now, nextRev, id, rev, ...(taken?.args ?? [])],
      },
      ...derivedStatements(id, nextRev, current.draft, current.draft),
      ...recorded({ id, rev: nextRev, kind: 'published', content: current.draft, userId: currentUser?.id, now, before: current }),
    ])
    if (!updated.rowsAffected) {
      if ((await get(id)).rev !== rev) return lostRace(id)
      const message = `Another published ${current.type} already uses the slug "${slugOf(current.draft)}"`
      throw invalid(message, [{ level: 'error', path: ['slug'], message }])
    }
    await events?.after(publishing)
    return get(id)
  }

  async function unpublish(id: string, rev: string, who?: Who): Promise<DocumentRecord> {
    const userId = idOf(who)
    const current = await get(id)
    if (typeof who === 'object') assertMayRemove(schema.getDocument(current.type), current.draft, who)
    await assertNotReferenced(id, 'unpublish')
    const nextRev = randomUUID()
    const [updated] = await db.batch([
      {
        // The condition repeats the check above so a reference added in between still blocks this.
        sql: `UPDATE documents SET published_json = NULL, published_at = NULL, rev = ? WHERE id = ? AND rev = ?
              AND NOT EXISTS (SELECT 1 FROM doc_refs WHERE target_id = ? AND source_id <> ? AND weak = 0 AND in_published = 1)`,
        args: [nextRev, id, rev, id, id],
      },
      ...derivedStatements(id, nextRev, current.draft, null),
      ...recorded({ id, rev: nextRev, kind: 'unpublished', content: current.draft, userId, now: Date.now(), before: current }),
    ])
    if (!updated.rowsAffected) {
      await assertNotReferenced(id, 'unpublish')
      return lostRace(id)
    }
    return get(id)
  }

  return { validate, publish, unpublish }
}
