'use client'
import { useCallback, useState } from 'react'
import type { DocumentRecord, Json } from '../core/content-store.js'
import { randomKey } from '../core/paths.js'
import { announceChange, ApiError, change } from './api.js'
import type { DocumentOperations } from './config.js'
import { navigate, useStudio } from './context.js'
import { withNewKeys } from './keys.js'
import { useToast } from './ui.js'
import type { useDocument } from './use-document.js'

interface Options {
  id: string
  type: string
  doc: Json
  state: ReturnType<typeof useDocument>
  setParams: (patch: Record<string, string | undefined>) => void
  backHref: string
  referenceHref: (type: string, id: string) => string
  translationHref: (document: Json) => string
}

/** What someone can do with a whole document. Each says how it went, and `busy` is true in the meantime. */
export function useOperations({ id, type, doc, state, setParams, backHref, referenceHref, translationHref }: Options) {
  const studio = useStudio()
  const toast = useToast()
  const { record, edit, act, flush, forget } = state
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await work(); toast(done) } catch (error) {
      toast((error as Error).message, 'danger')
      if (error instanceof ApiError && error.code === 'referenced') setParams({ inspect: 'used-by' })
    } finally { setBusy(false) }
  }, [toast, setParams])

  const operations: DocumentOperations = {
    patch: edit,
    publish: () => run(async () => {
      // A new document nobody typed in yet has not been saved.
      if (!record) edit([], { ...doc })
      await act('publish')
    }, 'The document was published'),
    unpublish: () => run(() => act('unpublish'), 'The document was unpublished'),
    discardChanges: () => run(() => act('discard'), 'All changes since last publish have been discarded'),
    duplicate: () => run(async () => {
      const copy = `${randomKey()}${randomKey()}`
      const { slug: _slug, translationGroup: _group, ...rest } = withNewKeys(doc)
      await change(`/documents/${copy}`, { method: 'PUT', body: { draft: rest, rev: null } })
      announceChange()
      navigate(studio.documentHref(type, copy) ?? referenceHref(type, copy))
    }, 'The document was duplicated'),
    remove: () => run(async () => {
      await change(`/documents/${id}`, { method: 'DELETE' })
      forget()
      announceChange()
      navigate(backHref)
    }, 'The document was deleted'),
  }
  const translate = (language: string) => run(async () => {
    if (!(await flush())) throw new Error('Your latest changes could not be saved, so no translation was made')
    const { id: _id, draft } = await change<DocumentRecord>(`/documents/${id}/translations`, { method: 'POST', body: { language } })
    announceChange()
    navigate(translationHref({ ...draft, _id }))
  }, 'The translation was created as a copy')
  const restore = (version: string) => run(async () => {
    await act('restore', { version: Number(version) })
    setParams({ version: undefined })
  }, 'The older version is now the draft')

  return { busy, operations, translate, restore }
}
