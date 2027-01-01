import type { Db } from '../db.js'
import type { CurrentUser, Schema } from '../schema/index.js'
import type { Translations } from '../translations.js'

export type Json = Record<string, any>
export interface DocumentRecord {
  id: string
  type: string
  draft: Json
  published: Json | null
  rev: string
  status: 'draft' | 'published'
  /** True when the draft differs from what is live. */
  hasChanges: boolean
  createdAt: number
  updatedAt: number
  publishedAt: number | null
}
export interface Backlink { sourceId: string; type: string; title: string; paths: string[]; weak: boolean; inPublished: boolean }
export interface ImportedDocument { id: string; draft: Json; published: Json | null; createdAt: number; updatedAt: number; publishedAt?: number }
/** `rev` is that of the document it was compared with, or null for a new one. */
export interface AppliedDocument { id: string; draft: Json; rev: string | null; /** Whether the draft changes. */ write: boolean; publish: boolean }
/** Shape returned to websites: the content plus system fields. */
export type ContentDocument = Json & { _id: string; _type: string; _createdAt: string; _updatedAt: string; _publishedAt: string | null }

/** A document that goes online. `previous` is what was online until now. */
export interface Publishing { id: string; type: string; document: Json; previous: Json | null; user?: CurrentUser }
export interface PublishEvents {
  /** Gives the reason when it has to be stopped. */
  before: (publishing: Publishing) => Promise<string | undefined>
  after: (publishing: Publishing) => Promise<void>
}

/** With a whole user, the rules of the schema are held. With an id it is only recorded who did it. */
export type Who = CurrentUser | string

/** What every part of the store works with. */
export interface Setup {
  db: Db
  schema: Schema
  indexedFields: string[]
  translations: Translations | null
  /** Versions kept per document. */
  history: number
  /** What plugins do around publishing. */
  events?: PublishEvents
}
/** One statement of a batch. */
export interface Statement { sql: string; args: unknown[] }
