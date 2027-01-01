import type { DocumentRecord } from '../core/content-store.js'
import type { Perspective } from '../core/query.js'
import { type Preview, previewOf, previewReferences } from '../core/preview.js'
import { withoutPrivate } from '../core/schema/compile.js'
import { isTranslated } from '../core/translations.js'
import type { Cms } from './cms.js'

export interface DocumentSummary extends Pick<DocumentRecord, 'id' | 'type' | 'status' | 'hasChanges' | 'updatedAt'> { preview: Preview; /** Only for types with translations. */ language?: string }

/** Adds previews to list items, fetching all referenced documents in one query. */
export async function summarize({ content, config, media }: Cms, records: DocumentRecord[], { perspective = 'draft', hidePrivate = false }: { perspective?: Perspective; /** For the assistant: as if `private` fields are empty. */ hidePrivate?: boolean } = {}): Promise<DocumentSummary[]> {
  const contentOf = (record: DocumentRecord) => {
    const document = (perspective === 'published' && record.published) || record.draft
    return hidePrivate ? withoutPrivate(config.schema.getDocument(record.type), document) : document
  }
  const typed = records.map((record) => ({ record, type: config.schema.getDocument(record.type) }))
  const related = await content.getMany(typed.flatMap(({ record, type }) => (type ? previewReferences(type, contentOf(record)) : [])))
  const summaries = typed.map(({ record, type }): DocumentSummary => ({
    id: record.id, type: record.type, status: record.status, hasChanges: record.hasChanges, updatedAt: record.updatedAt,
    ...(isTranslated(config.translations, record.type) && { language: contentOf(record).language }),
    // Documents of a type that was removed from the schema still get a row.
    preview: type ? previewOf(type, contentOf(record), (ref) => { const target = related.get(ref); return target && contentOf(target) }) : { title: String(record.draft.title ?? record.draft.name ?? record.id) },
  }))
  const urls = await media.urls(summaries.flatMap((s) => (s.preview.media ? [s.preview.media.assetId] : [])))
  for (const { preview } of summaries) if (preview.media) preview.media.url = urls.get(preview.media.assetId)
  return summaries
}
