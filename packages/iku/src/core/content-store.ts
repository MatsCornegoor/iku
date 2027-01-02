/** All reading and writing of content. This puts the parts in `content/` together. */
import { type AddressOptions, listAddresses } from './addresses.js'
import { createDerived } from './content/derived.js'
import { createDrafts } from './content/drafts.js'
import { createImporter } from './content/import.js'
import { createPublisher } from './content/publish.js'
import { createQueries } from './content/query.js'
import { createReader } from './content/read.js'
import { createTranslator } from './content/translate.js'
import type { Setup } from './content/types.js'
import { listVersions, versionContent } from './history.js'

export type { Backlink, ContentDocument, DocumentRecord, ImportedDocument, Json, PublishEvents } from './content/types.js'
export { extractReferences } from './content/derived.js'
export { ID, MAX_BYTES } from './content/drafts.js'
export { PUBLIC_EXPAND } from './content/expand.js'
export { APPLIED } from './content/import.js'

type Options = Pick<Setup, 'db' | 'schema' | 'events'> & Partial<Setup>

export function createContentStore({ db, schema, indexedFields = [], translations = null, history = 0, events }: Options) {
  const setup: Setup = { db, schema, indexedFields, translations, history, events }
  const reader = createReader(setup)
  const derived = createDerived(setup, reader)
  const drafts = createDrafts(setup, reader, derived)
  const { find, get, getMany, list, backlinks } = reader
  const { save, discard, restore, remove } = drafts
  const { validate, publish, unpublish } = createPublisher(setup, reader, derived)
  const { importMany, applyAll } = createImporter(setup, reader, derived)
  const { translate, translationsOf } = createTranslator(setup, reader, drafts)
  const { query, scan } = createQueries(setup, reader)

  const versions = (id: string) => listVersions(db, id)
  const version = (id: string, versionId: number) => versionContent(db, id, versionId)
  const addresses = (options: AddressOptions) => listAddresses(db, translations, options)

  return {
    events, refreshSearch: derived.refreshSearch, versions, version, restore, importMany, applyAll, translate, translationsOf,
    find, get, getMany, save, validate, publish, unpublish, discard, remove, list, query, scan, backlinks, addresses,
  }
}
export type ContentStore = ReturnType<typeof createContentStore>
