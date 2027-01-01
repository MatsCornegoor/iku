'use client'
import { useEffect, useRef, useState } from 'react'
import type { Asset } from '../core/media-store.js'
import type { DocumentSummary } from '../server/summaries.js'
import { api, load, ride } from './api.js'

export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** Returning to the studio refreshes lists, but not at every click between the form and the preview. */
const FRESH_MS = 10_000

/** Loads a path and keeps the previous data while loading the next. Pass null to skip. `live` keeps it up to date after changes. */
export function useApi<T>(path: string | null, options: { live?: boolean } = {}): { data?: T; error?: Error; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ path: string | null; data?: T; error?: Error }>({ path: null })
  const [version, setVersion] = useState(0)
  const running = useRef<AbortController>(undefined)
  const at = useRef(0)
  useEffect(() => {
    if (!path) return
    const controller = running.current = new AbortController()
    load<T>(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) { at.current = Date.now(); setState({ path, data }) } })
      .catch((error) => { if (!controller.signal.aborted) setState((s) => ({ path, data: s.path === path ? s.data : undefined, error })) })
    return () => controller.abort()
  }, [path, version])
  useEffect(() => {
    if (!options.live || !path) return
    const refresh = () => { if (Date.now() - at.current > FRESH_MS) setVersion((v) => v + 1) }
    window.addEventListener('focus', refresh)
    const leave = ride({
      request: () => ({ method: 'GET', path }),
      // An answer still on its way is older than this one.
      done: (data) => { running.current?.abort(); at.current = Date.now(); setState({ path, data }) },
    })
    return () => { window.removeEventListener('focus', refresh); leave() }
  }, [options.live, path])
  return { data: state.data, error: state.error, loading: path !== null && state.path !== path, reload: () => setVersion((v) => v + 1) }
}

/** The result of a GROQ query, for dashboards and other components of your own. Drafts count, unless you ask for `published`. */
export function useGroq<T>(query: string, params: Record<string, unknown> = {}, perspective: 'draft' | 'published' = 'draft'): { data?: T; error?: Error; reload: () => void } {
  const body = JSON.stringify({ query, params, perspective })
  const [state, setState] = useState<{ body?: string; data?: T; error?: Error }>({})
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    api<{ result: T }>('/groq', { method: 'POST', body: JSON.parse(body), signal: controller.signal })
      .then(({ result }) => setState({ body, data: result }))
      .catch((error) => { if (!controller.signal.aborted) setState({ body, error }) })
    return () => controller.abort()
  }, [body, version])
  return { ...(state.body === body && { data: state.data, error: state.error }), reload: () => setVersion((v) => v + 1) }
}

const assets = new Map<string, Promise<Asset | null>>()
export const rememberAsset = (asset: Asset) => assets.set(asset.id, Promise.resolve(asset))

/** `undefined` while loading, `null` when the file no longer exists. */
export function useAsset(id: string | undefined): Asset | null | undefined {
  const [loaded, setLoaded] = useState<{ id: string; asset: Asset | null }>()
  useEffect(() => {
    if (!id) return
    let active = true
    if (!assets.has(id)) {
      assets.set(id, load<Asset>(`/media/${id}`).catch((error) => {
        // Only remember "gone"; other failures should be tried again.
        if (error.status !== 404) assets.delete(id)
        return null
      }))
    }
    void assets.get(id)!.then((asset) => { if (active) setLoaded({ id, asset }) })
    return () => { active = false }
  }, [id])
  return loaded && loaded.id === id ? loaded.asset : undefined
}

export function useSummary(id: string | undefined): DocumentSummary | null | undefined {
  const { data, loading } = useApi<{ items: DocumentSummary[] }>(id ? `/documents?ids=${encodeURIComponent(id)}` : null)
  if (!id || loading || !data) return undefined
  return data.items[0] ?? null
}
