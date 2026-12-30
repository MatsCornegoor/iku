import type { Asset, UploadTicket } from '../core/media-store.js'

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any, public requestId?: string) { super(message) }
}

interface Options { method?: string; body?: unknown; keepalive?: boolean; signal?: AbortSignal }
interface Item { method: string; path: string; body?: unknown }
type Outcome = { status: number; body: any }

/** Something on screen that wants fresh data after a change. It travels along with the save. */
export interface Rider { request: () => Item | null; done: (result: any) => void }
const riders = new Set<Rider>()
export function ride(rider: Rider): () => void { riders.add(rider); return () => { riders.delete(rider) } }

/** The server takes this many at once. */
const BATCH = 20
const unpack = <T>(outcome: Outcome): T => {
  if (outcome.status < 400) return outcome.body as T
  const { code = 'unknown', message = 'Request failed', details, requestId } = outcome.body?.error ?? {}
  throw new ApiError(outcome.status, code, message, details, requestId)
}

/**
 * Changes something, and refreshes everything on screen in the same call. Serverless hosts count
 * calls, and a save happens at every pause in typing.
 */
export async function change<T = unknown>(path: string, options: { method: string; body?: unknown }): Promise<T> {
  const along = [...riders].flatMap((rider) => { const request = rider.request(); return request ? [{ rider, request }] : [] }).slice(0, BATCH - 1)
  if (!along.length) return api<T>(path, options)
  const [first, ...rest] = await api<Outcome[]>('/batch', { method: 'POST', body: [{ path, ...options }, ...along.map((a) => a.request)] })
  const result = unpack<T>(first)
  rest.forEach((outcome, i) => { if (outcome.status < 400 && riders.has(along[i].rider)) along[i].rider.done(outcome.body) })
  return result
}

let queue: { item: Item; signal?: AbortSignal; resolve: (value: any) => void; reject: (error: unknown) => void }[] = []
/** Like `api`, but requests made at nearly the same moment share one call. */
export function load<T = unknown>(path: string, { method = 'GET', body, signal }: Options = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!queue.length) setTimeout(send, 10)
    queue.push({ item: { method, path, ...(body !== undefined && { body }) }, signal, resolve, reject })
  })
}
async function send() {
  const waiting = queue.filter((q) => !q.signal?.aborted)
  queue = []
  for (let i = 0; i < waiting.length; i += BATCH) {
    const part = waiting.slice(i, i + BATCH)
    if (part.length === 1) {
      const [{ item: { path, ...rest }, signal, resolve, reject }] = part
      api(path, { ...rest, signal }).then(resolve, reject)
      continue
    }
    api<Outcome[]>('/batch', { method: 'POST', body: part.map((q) => q.item) }).then(
      (outcomes) => part.forEach((q, n) => { try { q.resolve(unpack(outcomes[n])) } catch (error) { q.reject(error) } }),
      (error) => part.forEach((q) => q.reject(error)),
    )
  }
}

export async function api<T = unknown>(path: string, options: Options = {}): Promise<T> {
  const { body, ...rest } = options
  let response: Response
  try {
    response = await fetch(`/api/cms${path}`, {
      ...rest, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError(0, 'offline', 'Cannot reach the server. Check your connection.')
  }
  const json = await response.json().catch(() => null)
  if (!response.ok) {
    const { code = 'unknown', message = `Request failed (${response.status})`, details, requestId } = json?.error ?? {}
    throw new ApiError(response.status, code, message, details, requestId)
  }
  return json as T
}

/** Uploads straight to storage with a presigned URL, then registers the file. */
export async function upload(file: File): Promise<Asset> {
  const ticket = await api<UploadTicket>('/media/presign', { method: 'POST', body: { filename: file.name, mimeType: file.type, size: file.size } })
  const response = await fetch(ticket.url, { method: 'PUT', body: file, headers: ticket.headers })
    .catch(() => { throw new ApiError(0, 'upload_failed', 'The upload was blocked. Check the CORS settings of the storage bucket.') })
  if (!response.ok) throw new ApiError(response.status, 'upload_failed', `Storage refused the upload (${response.status})`)
  return api<Asset>('/media/complete', { method: 'POST', body: { key: ticket.key, meta: { filename: file.name, ...(await imageSize(file)) } } })
}

async function imageSize(file: File): Promise<{ width?: number; height?: number }> {
  if (!file.type.startsWith('image/')) return {}
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try {
    await image.decode()
    return image.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight } : {}
  } catch { return {} } finally { URL.revokeObjectURL(image.src) }
}

/** Tells open previews, in this tab or another, to show the new draft. Lists were refreshed by `change`. */
export function announceChange() {
  const channel = new BroadcastChannel('iku:changed')
  channel.postMessage(null)
  channel.close()
}

export const formatSize = (bytes: number) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`)

export function relativeTime(timestamp: number): string {
  const seconds = Math.round((timestamp - Date.now()) / 1000)
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' })
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(seconds) >= size) return unit === 'day' && Math.abs(seconds) > 7 * size ? new Date(timestamp).toLocaleDateString() : format.format(Math.round(seconds / size), unit)
  }
  return 'just now'
}
