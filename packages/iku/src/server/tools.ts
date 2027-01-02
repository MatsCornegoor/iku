import { tool } from 'ai'
import { z } from 'zod'
import type { DocumentRecord, Json } from '../core/content-store.js'
import { AppError, badRequest, notFound } from '../core/errors.js'
import { log } from '../core/log.js'
import { isObject, pathToString, randomKey } from '../core/paths.js'
import { withoutPrivate } from '../core/schema/compile.js'
import { type CurrentUser, evaluate, initialValueOf, type SchemaType } from '../core/schema/index.js'
import type { Cms } from './cms.js'
import { inStudio, openTypes } from './content-model.js'
import { groqFor } from './queries.js'
import { summarize } from './summaries.js'

/** Tools the browser runs, after the editor pressed a button. The server has no way to publish from a chat. */
export const ASKS_EDITOR = ['publish_document', 'unpublish_document'] as const

/** In characters. More than this says little and costs a lot. */
const MAX_RESULT = 120_000

/** What Claude can do. Everything goes through the same checks as the work of the editor who asks. */
export function assistantTools(cms: Cms, user: CurrentUser) {
  const typeName = z.enum(openTypes(cms.config).map((t) => t.name) as [string, ...string[]])
  const documents = documentsFor(cms, user)
  return {
    ...readingTools(cms, user, typeName, documents),
    ...writingTools(cms, user, typeName, documents),
    ...askingTools(typeName),
  }
}

type TypeName = z.ZodType<string, string>
type Documents = ReturnType<typeof documentsFor>

function readingTools(cms: Cms, user: CurrentUser, typeName: TypeName, { open, without, read, shown, report }: Documents) {
  return {
    find_documents: tool({
      description: 'Finds documents by type and by words in their text. Documents must have all the words, or parts of them, so use few. '
        + 'Best matches first, or the newest changes without a search. Gives titles and ids, not the content.',
      inputSchema: z.object({
        type: typeName.optional(),
        search: z.string().max(200).optional(),
        language: z.string().max(40).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      }),
      execute: attempt('find_documents', async ({ type, search, language, limit = 20 }) => {
        const { items, total } = await cms.content.list({ type: type ?? open, search, limit, language, perspective: 'draft' })
        const found = await summarize(cms, items, { hidePrivate: true })
        return {
          total,
          documents: found.map((s) => ({
            id: s.id, type: s.type, title: s.preview.title, subtitle: s.preview.subtitle, language: s.language,
            status: statusOf(s), edited: new Date(s.updatedAt).toISOString(),
          })),
        }
      }),
    }),
    query_content: tool({
      description: 'Runs a GROQ query on all content, drafts included. For questions that find_documents cannot answer, '
        + 'such as counting, or finding posts without an image. Select only the fields you need.',
      inputSchema: z.object({ query: z.string().max(5000) }),
      execute: attempt('query_content', async ({ query }) => {
        const result = await groqFor(cms, user, query, {}, { perspective: 'draft', maxSize: MAX_RESULT, without })
        return { result: result ?? null }
      }),
    }),
    get_document: tool({
      description: 'Reads one document: its draft with all fields, and the rev that you need to change it.',
      inputSchema: z.object({ id: z.string().max(128) }),
      execute: attempt('get_document', async ({ id }) => {
        const record = await read(id)
        return { ...(await report(record)), content: shown(record) }
      }),
    }),
    find_files: tool({
      description: 'Finds images and other files in the media library by name, title, alternative text, description or tag. '
        + 'Newest first. Without a search it gives the last ones.',
      inputSchema: z.object({
        search: z.string().max(200).optional(),
        kind: z.enum(['image', 'file']).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      execute: attempt('find_files', async ({ search, kind, limit = 30 }) => {
        const { items, total } = await cms.media.list({ search, kind, limit })
        return {
          total,
          files: items.map(({ id, key, mimeType, meta }) => ({
            id, name: meta.filename ?? key.split('/').pop(), type: mimeType,
            width: meta.width, height: meta.height, title: meta.title, alt: meta.alt, tags: meta.tags,
          })),
        }
      }),
    }),
  }
}

function writingTools(cms: Cms, user: CurrentUser, typeName: TypeName, { read, shown, report }: Documents) {
  const { schema, translations, history } = cms.config
  const fieldValues = z.record(z.string(), z.unknown())
  return {
    create_draft: tool({
      description: 'Makes a new document. It is a draft: visitors do not see it.',
      inputSchema: z.object({
        type: typeName,
        language: z.string().max(40).optional().describe('Only for types that exist in several languages'),
        fields: fieldValues,
      }),
      execute: attempt('create_draft', async ({ type, language, fields }) => {
        if (language && !translations?.languages.some((l) => l.id === language)) {
          throw badRequest(`"${language}" is not one of the languages of this site`)
        }
        const schemaType = schema.getDocument(type)!
        const initial = {
          ...initialValueOf(schemaType, { currentUser: user }), _type: type,
          ...(language && translations!.types.includes(type) && { language }),
        }
        const draft = change(schemaType, initial, fields, user)
        const made = await report(await cms.content.save(`${randomKey()}${randomKey()}`, draft, null, { user }))
        const own = schemaType.fields.filter((f) => f.private && f.type.hidden !== true).map((f) => `"${f.type.title}"`)
        return { ...made, ...(own.length && { onlyEditors: `Only an editor can fill in ${own.join(', ')}, in the studio. Tell them.` }) }
      }),
    }),
    // Without a history nobody could get back what was there.
    ...(history > 0 && {
      update_draft: tool({
        description: 'Changes fields of a document. What is published stays the same, and the editor can go back to the earlier version.',
        inputSchema: z.object({
          id: z.string().max(128),
          rev: z.string().max(64).describe('From get_document, or from your last change'),
          fields: fieldValues.describe('Only the fields that change, each with its complete new value; null empties a field'),
        }),
        execute: attempt('update_draft', async ({ id, rev, fields }) => {
          const { type, draft } = await read(id)
          const schemaType = schema.getDocument(type)
          if (!schemaType) throw badRequest(`The type "${type}" no longer exists`)
          return report(await cms.content.save(id, change(schemaType, draft, fields, user), rev, { user, checkpoint: true }))
        }),
      }),
    }),
    ...(translations && {
      start_translation: tool({
        description: 'Makes a copy of a document for another language, or gives the one that exists. Translate it with update_draft after that.',
        inputSchema: z.object({ id: z.string().max(128), language: z.string().max(40) }),
        execute: attempt('start_translation', async ({ id, language }) => {
          await read(id)
          const record = await cms.content.translate(id, language, user)
          return { ...(await report(record)), content: shown(record) }
        }),
      }),
    }),
  }
}

/** No `execute`: see ASKS_EDITOR. */
function askingTools(typeName: TypeName) {
  const inputSchema = z.object({ id: z.string().max(128), type: typeName })
  return {
    publish_document: tool({
      description: 'Asks the editor to publish a document, with a button. The result says whether they did.', inputSchema,
    }),
    unpublish_document: tool({
      description: 'Asks the editor to take a document offline, with a button. The result says whether they did.', inputSchema,
    }),
  }
}

/** Documents as Claude may see them: without private fields, and without the types that are kept away. */
function documentsFor(cms: Cms, user: CurrentUser) {
  const { schema } = cms.config
  const open = openTypes(cms.config).map((t) => t.name)
  const without = schema.documentTypes.filter((t) => !t.ai).map((t) => t.name)

  /** As if documents of a type that is kept away do not exist. */
  async function read(id: string) {
    const record = await cms.content.get(id)
    if (without.includes(record.type)) throw notFound()
    return record
  }

  const shown = (record: DocumentRecord) => withoutPrivate(schema.getDocument(record.type), record.draft)

  async function report(record: DocumentRecord) {
    // Rules can put any value in their message, so they only get what Claude may see.
    const [[summary], all] = await Promise.all([
      summarize(cms, [record], { hidePrivate: true }),
      cms.content.validate(record.id, shown(record), user),
    ])
    const markers = all.filter((m) => !schema.getDocument(record.type)?.fields.some((f) => f.private && f.name === m.path[0]))
    return {
      id: record.id, type: record.type, title: summary.preview.title, rev: record.rev, status: statusOf(record),
      problems: markers.map((m) => `${m.path.length ? `${pathToString(m.path)}: ` : ''}${m.message}`),
    }
  }

  return { open, without, read, shown, report }
}

function statusOf({ status, hasChanges }: Pick<DocumentRecord, 'status' | 'hasChanges'>) {
  if (status === 'draft') return 'never published'
  return hasChanges ? 'published, with changes that are not published' : 'published'
}

/** Expected failures go back to Claude, which can often solve them. */
const attempt = <I, O>(name: string, work: (input: I) => Promise<O>) => async (input: I): Promise<O | { error: string }> => {
  try {
    const result = await work(input)
    if (JSON.stringify(result).length > MAX_RESULT) return { error: 'The result is too long. Ask for less at a time.' }
    return result
  } catch (error) {
    if (error instanceof AppError) {
      const outdated = error.status === 409 && error.code !== 'referenced'
      return { error: outdated ? 'Someone changed this document in the meantime. Read it again.' : error.message }
    }
    log.error('assistant.tool_failed', { tool: name, error })
    return { error: 'This did not work because of a problem in the CMS.' }
  }
}

/** Only fields that exist and that this editor may change. */
function change(type: SchemaType, document: Json, fields: Json, user: CurrentUser): Json {
  const context = (value: unknown) => ({ document, parent: document, value, currentUser: user })
  if (evaluate(type.readOnly, { ...context(document), parent: undefined })) throw badRequest('This document is read-only')
  const next = { ...document }
  for (const [name, value] of Object.entries(fields)) {
    const field = type.fields.find((f) => f.name === name)
    // Whatever the value is, so that the answer tells nothing.
    if (field?.private) throw badRequest(`"${name}" is private. Only an editor can see or change it, ${inStudio(field.type.title)}.`)
    if (!field || name === 'translationGroup' || name === 'language') {
      const names = type.fields.filter((f) => !f.private).map((f) => f.name).join(', ')
      throw badRequest(`"${name}" is not a field that you can change. The fields are: ${names}`)
    }
    if (evaluate(field.type.readOnly, context(document[name]))) throw badRequest(`"${name}" is read-only`)
    if (value === null) delete next[name]
    else next[name] = complete(value)
  }
  return next
}

/** Fills in what a model easily forgets: keys of list items, and the fixed parts of rich text. */
export function complete(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (!isObject(item)) return complete(item)
      return { ...(complete(item) as Json), _key: typeof item._key === 'string' && item._key ? item._key : randomKey() }
    })
  }
  if (!isObject(value)) return value
  const done: Json = Object.fromEntries(Object.entries(value).map(([key, child]) => [key, complete(child)]))
  if (done._type === 'block') return { style: 'normal', markDefs: [], ...done }
  if (done._type === 'span') return { marks: [], ...done }
  return done
}
