import { unzipSync } from 'fflate'
import type { FileUIPart } from 'ai'
import { useCallback, useRef, useState } from 'react'
import { randomKey } from '../core/paths.js'
import { upload } from './api.js'

/** A file in a message. It is in the media library, and Claude gets a small picture of it. */
export interface Attached { id: string; name: string; type: string; url: string; width?: number; height?: number; seen?: boolean }
export interface Attachment { key: string; name: string; state: 'waiting' | 'uploading' | 'done' | 'failed'; error?: string; asset?: Attached; preview?: string }

const MAX_FILES = 100
const MAX_BYTES = 100 * 1024 * 1024
const MAX_UNPACKED = 500 * 1024 * 1024
/** Claude looks at this many pictures per message; the rest it only knows by name. */
export const MAX_SEEN = 24
const PREVIEW = 512
const AT_ONCE = 3

const TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const typeOf = (name: string) => TYPES[name.split('.').pop()!.toLowerCase()]
/** What computers put in a folder by themselves. */
const isHidden = (path: string) => /(^|\/)(\.|__MACOSX\/|Thumbs\.db$|desktop\.ini$)/i.test(path)

interface Found { path: string; file: File }

/** The files in a zip that the media library takes. The names keep their folder, which often says what is in them. */
export function unpack(name: string, data: Uint8Array): { files: Found[]; skipped: number } {
  let total = 0
  let skipped = 0
  let count = 0
  const entries = unzipSync(data, {
    filter: ({ name: path, originalSize }) => {
      if (path.endsWith('/') || isHidden(path)) return false
      if (!typeOf(path) || originalSize > MAX_BYTES || ++count > MAX_FILES) { skipped++; return false }
      total += originalSize
      if (total > MAX_UNPACKED) throw new Error(`${name} is too large to unpack here`)
      return true
    },
  })
  const files = Object.entries(entries).map(([path, bytes]) => ({ path, file: new File([bytes as BlobPart], path.split('/').pop()!, { type: typeOf(path) }) }))
  return { files: files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true })), skipped }
}

const isZip = (file: File) => /\.zip$/i.test(file.name) || /zip-compressed$|^application\/zip$/.test(file.type)

/** Everything that was dropped, also what is inside folders. Has to be called during the event itself. */
export function droppedFiles(data: DataTransfer): Promise<Found[]> {
  const entries = [...data.items].flatMap((item) => (item.kind === 'file' ? [{ entry: item.webkitGetAsEntry?.() ?? null, file: item.getAsFile() }] : []))
  const read = async (entry: FileSystemEntry): Promise<Found[]> => {
    const path = entry.fullPath.replace(/^\//, '')
    if (isHidden(path)) return []
    if (entry.isFile) return [{ path, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) }]
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const found: Found[] = []
    // A browser gives at most a hundred at a time.
    for (;;) {
      const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
      if (!part.length || found.length > MAX_FILES) return found
      for (const child of part) found.push(...await read(child))
    }
  }
  return Promise.all(entries.map(({ entry, file }) => (entry?.isDirectory ? read(entry) : file ? [{ path: file.name, file }] : []))).then((all) => all.flat())
}

/** A small JPEG for Claude to look at. Undefined when this browser cannot show the file. */
async function previewOf(file: File): Promise<string | undefined> {
  if (!file.type.startsWith('image/')) return
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const [width, height] = [image.naturalWidth || PREVIEW, image.naturalHeight || PREVIEW]
    const scale = Math.min(1, PREVIEW / Math.max(width, height))
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) })
    const context = canvas.getContext('2d')!
    // Transparent pictures would otherwise get a black background.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.6)
  } catch { return undefined } finally { URL.revokeObjectURL(url) }
}

/** The files for the next message. They are uploaded as soon as they are added. */
export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([])
  const [notice, setNotice] = useState<string>()
  const [unpacking, setUnpacking] = useState(false)
  const queue = useRef<{ key: string; found: Found }[]>([])
  const running = useRef(0)
  const count = useRef(0)
  count.current = items.length

  const update = (key: string, patch: Partial<Attachment>) => setItems((all) => all.map((a) => (a.key === key ? { ...a, ...patch } : a)))
  const work = useCallback(async () => {
    if (running.current >= AT_ONCE) return
    running.current++
    for (let next = queue.current.shift(); next; next = queue.current.shift()) {
      const { key, found: { path, file } } = next
      update(key, { state: 'uploading' })
      try {
        const preview = await previewOf(file)
        if (preview) update(key, { preview })
        const asset = await upload(file)
        update(key, { state: 'done', asset: { id: asset.id, name: path.slice(-300), type: asset.mimeType, url: asset.url, width: asset.meta.width, height: asset.meta.height } })
      } catch (error) { update(key, { state: 'failed', error: (error as Error).message }) }
    }
    running.current--
  }, [])

  const add = useCallback(async (given: Found[] | Promise<Found[]>) => {
    setNotice(undefined)
    setUnpacking(true)
    const notes: string[] = []
    const found: Found[] = []
    try {
      for (const one of await given) {
        if (!isZip(one.file)) {
          // Some systems do not tell the type.
          found.push(one.file.type || !typeOf(one.path) ? one : { ...one, file: new File([one.file], one.file.name, { type: typeOf(one.path) }) })
          continue
        }
        if (one.file.size > MAX_UNPACKED) { notes.push(`${one.file.name} is too large to unpack here.`); continue }
        try {
          const { files, skipped } = unpack(one.file.name, new Uint8Array(await one.file.arrayBuffer()))
          found.push(...files)
          if (skipped) notes.push(`${skipped} ${skipped === 1 ? 'file' : 'files'} in ${one.file.name} left out.`)
        } catch (error) { notes.push(/too large/.test((error as Error).message) ? `${(error as Error).message}.` : `${one.file.name} could not be opened. Is it a zip without a password?`) }
      }
      const room = Math.max(0, MAX_FILES - count.current)
      if (found.length > room) notes.push(`A message can have ${MAX_FILES} files, so ${found.length - room} were left out.`)
      const added = found.slice(0, room).map((f) => ({ key: randomKey(), found: f }))
      setItems((all) => [...all, ...added.map(({ key, found: { path } }): Attachment => ({ key, name: path, state: 'waiting' }))])
      queue.current.push(...added)
      for (let i = 0; i < AT_ONCE; i++) void work()
    } catch { notes.push('These files could not be read.') } finally {
      setUnpacking(false)
      if (notes.length) setNotice(notes.join(' '))
    }
  }, [work])

  const remove = useCallback((key: string) => {
    queue.current = queue.current.filter((q) => q.key !== key)
    setItems((all) => all.filter((a) => a.key !== key))
  }, [])

  /** For the message: the files in the library, and small pictures of the first ones. */
  const take = (): { files: Attached[]; pictures: FileUIPart[] } => {
    const pictures: FileUIPart[] = []
    const files = items.flatMap(({ asset, preview }) => {
      if (!asset) return []
      const seen = !!preview && pictures.length < MAX_SEEN
      if (seen) pictures.push({ type: 'file', mediaType: 'image/jpeg', url: preview })
      return [{ ...asset, seen }]
    })
    // What is still on its way stays for the next message.
    setItems((all) => all.filter((a) => a.state === 'waiting' || a.state === 'uploading'))
    setNotice(undefined)
    return { files, pictures }
  }
  const busy = unpacking || items.some((a) => a.state === 'waiting' || a.state === 'uploading')
  return { items, notice, busy, add, remove, take, ready: items.some((a) => a.asset) }
}
export type Attachments = ReturnType<typeof useAttachments>
