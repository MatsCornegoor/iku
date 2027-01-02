'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentRecord, Json } from '../core/content-store.js'
import { getAt, type Path, setAt } from '../core/paths.js'
import { type Marker, validateDocument } from '../core/schema/index.js'
import { announceChange, api, ApiError, change, load as fetchDocument } from './api.js'
import { useStudio } from './context.js'

const AUTOSAVE_MS = 700
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
export type Updater = unknown | ((current: any) => unknown)

/** How to save each document on screen. One that just closed stays until its last changes are saved. */
const open = new Set<() => Promise<boolean>>()
/** Resolves to false when something could not be saved. */
export async function saveAll(): Promise<boolean> {
  // Rich text gives its last words after a short pause in typing.
  if (open.size) await new Promise((done) => setTimeout(done, 300))
  return (await Promise.all([...open].map((save) => save()))).every(Boolean)
}

/** Loads one document, autosaves edits with revision checks, and validates while typing. */
/** `initial` gives the value of a document that does not exist yet; without it, a missing document is an error. */
export function useDocument({ id, type, initial }: { id: string; type: string; initial?: () => Json }) {
  const { schema, currentUser: user } = useStudio()
  const [doc, setDoc] = useState<Json>()
  const [record, setRecord] = useState<DocumentRecord | null>(null)
  const [loadError, setLoadError] = useState<string>()
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState<string>()
  const [markers, setMarkers] = useState<Marker[]>([])
  const [serverMarkers, setServerMarkers] = useState<Marker[]>([])
  /** Changes when the whole value was replaced, so editors with their own state start over. */
  const [version, setVersion] = useState(0)

  // The save loop reads refs because it runs outside React's render cycle.
  const latest = useRef<Json | undefined>(undefined)
  const saved = useRef<Json | undefined>(undefined)
  const rev = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const running = useRef<Promise<boolean> | null>(null)
  const blocked = useRef(false)
  /** The next save writes over someone's work, so theirs has to stay in the history. */
  const checkpoint = useRef(false)

  const adopt = useCallback((next: DocumentRecord | null, value: Json) => {
    clearTimeout(timer.current)
    latest.current = saved.current = value
    rev.current = next?.rev ?? null
    blocked.current = false
    setRecord(next)
    setDoc(value)
    setSaveState('saved')
    setSaveError(undefined)
    setServerMarkers([])
    setVersion((v) => v + 1)
  }, [])

  const start = useRef(initial)
  const load = useCallback(async () => {
    try {
      const found = await fetchDocument<DocumentRecord>(`/documents/${id}`)
      if (found.type !== type) return setLoadError(`This document has type "${found.type}", not "${type}"`)
      adopt(found, found.draft)
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && start.current) adopt(null, start.current())
      else setLoadError((error as Error).message)
    }
  }, [id, type, adopt])
  useEffect(() => { void load() }, [load])

  /** Saves until nothing is left to save. Resolves to false when that was not possible. */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current)
    return (running.current ??= (async () => {
      while (latest.current !== saved.current) {
        if (blocked.current) return false
        const value = latest.current!
        setSaveState('saving')
        try {
          const next = await change<DocumentRecord>(`/documents/${id}`, { method: 'PUT', body: { draft: value, rev: rev.current, ...(checkpoint.current && { checkpoint: true }) } })
          checkpoint.current = false
          rev.current = next.rev
          saved.current = value
          setRecord(next)
          announceChange()
        } catch (error) {
          const conflicted = error instanceof ApiError && error.code === 'rev_mismatch'
          blocked.current = conflicted
          setSaveState(conflicted ? 'conflict' : 'error')
          setSaveError((error as Error).message)
          return false
        }
      }
      setSaveState('saved')
      setSaveError(undefined)
      return true
    })().finally(() => { running.current = null }))
  }, [id])

  const edit = useCallback((path: Path, update: Updater) => {
    const current = latest.current
    if (!current) return
    const next = setAt(current, path, typeof update === 'function' ? update(getAt(current, path)) : update)
    if (next === current) return
    latest.current = next
    setDoc(next)
    setServerMarkers([])
    if (blocked.current) return
    setSaveState('dirty')
    clearTimeout(timer.current)
    timer.current = setTimeout(flush, AUTOSAVE_MS)
  }, [flush])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (latest.current === saved.current) return
      void flush()
      e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    open.add(flush)
    return () => {
      window.removeEventListener('beforeunload', warn)
      // Moving to another document inside the studio: save what is still pending.
      if (latest.current !== saved.current) void flush().finally(() => open.delete(flush))
      else open.delete(flush)
    }
  }, [flush])

  useEffect(() => {
    if (!doc) return
    let active = true
    const wait = setTimeout(async () => {
      const result = await validateDocument(schema, doc, user)
      if (active) setMarkers(result.markers)
    }, 150)
    return () => { active = false; clearTimeout(wait) }
  }, [doc, schema, user])

  const act = useCallback(async (action: 'publish' | 'unpublish' | 'discard' | 'restore', more: { version?: number } = {}) => {
    if (!(await flush())) throw new Error('Your latest changes could not be saved, so nothing was changed.')
    try {
      const next = await change<DocumentRecord>(`/documents/${id}/${action}`, { method: 'POST', body: { rev: rev.current, ...more } })
      if (action === 'discard' || action === 'restore') adopt(next, next.draft)
      else { rev.current = next.rev; setRecord(next) }
      announceChange()
    } catch (error) {
      if (error instanceof ApiError && error.details?.markers) setServerMarkers(error.details.markers)
      if (error instanceof ApiError && error.code === 'rev_mismatch') { blocked.current = true; setSaveState('conflict') }
      throw error
    }
  }, [id, flush, adopt])

  /** Conflict resolution: take the other version, or save this one on top of it. */
  const resolveConflict = useCallback(async (keep: 'mine' | 'theirs') => {
    if (keep === 'theirs') return load()
    const current = await api<DocumentRecord>(`/documents/${id}`)
    rev.current = current.rev
    blocked.current = false
    // Forces a save even if nothing changed locally since the last attempt.
    saved.current = undefined
    checkpoint.current = true
    await flush()
  }, [id, load, flush])

  /** The revision this tab is at, to compare with what the server reports later. */
  const currentRev = useCallback(() => rev.current, [])
  /** Shows a newer version made elsewhere, unless there is unsaved work here. `from` is where this tab was when it asked. */
  const catchUp = useCallback(async (serverRev: string | null, from: string | null): Promise<boolean> => {
    const idle = () => !!latest.current && rev.current === from && latest.current === saved.current && !running.current && !blocked.current
    if (!serverRev || serverRev === from || !idle()) return false
    const next = await api<DocumentRecord>(`/documents/${id}`)
    // Someone may have started typing in the meantime.
    if (!idle()) return false
    adopt(next, next.draft)
    return true
  }, [id, adopt])

  /** Call after deleting, so that leaving the page does not write the document back. */
  const forget = useCallback(() => { clearTimeout(timer.current); saved.current = latest.current }, [])

  const allMarkers = useMemo(() => [...markers, ...serverMarkers.filter((s) => !markers.some((m) => m.message === s.message && JSON.stringify(m.path) === JSON.stringify(s.path)))], [markers, serverMarkers])
  return { doc, record, loadError, saveState, saveError, markers: allMarkers, version, edit, flush, act, resolveConflict, forget, currentRev, catchUp }
}
