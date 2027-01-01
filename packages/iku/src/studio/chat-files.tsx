'use client'
import { CircleAlertIcon, ImagesIcon, LoaderCircleIcon, XIcon } from 'lucide-react'
import { type DragEvent, type ReactNode, useRef, useState } from 'react'
import { type Attached, type Attachment, type Attachments, droppedFiles, MAX_SEEN } from './attachments.js'
import { Icon } from './ui.js'

/** Files can be dropped anywhere on the chat, also in folders. */
export function DropZone({ attachments, children }: { attachments: Attachments; children: ReactNode }) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  const drop = (e: DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    depth.current = 0
    setOver(false)
    void attachments.add(droppedFiles(e.dataTransfer))
  }
  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragEnter={(e) => { if (hasFiles(e)) { depth.current++; setOver(true) } }}
      onDragLeave={(e) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false) } }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault() }}
      onDrop={drop}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-field-line-hover bg-bg/90 text-base font-medium">
          <span className="flex items-center gap-2.5"><Icon icon={ImagesIcon} className="size-5" />Drop photos, a folder or a zip</span>
        </div>
      )}
    </div>
  )
}

const tile = 'relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-hover text-xs font-medium uppercase text-muted-foreground'
const extension = (name: string) => name.split('.').pop()

/** The files that go along with the next message. */
export function AttachmentTiles({ attachments: { items, notice, busy, remove } }: { attachments: Attachments }) {
  if (!items.length && !notice && !busy) return null
  const done = items.filter((a) => a.state === 'done').length
  const failed = items.filter((a) => a.state === 'failed')
  const ready = [
    done > 0 && `${done} ${done === 1 ? 'file' : 'files'} ready.`,
    done > MAX_SEEN && `Claude sees the first ${MAX_SEEN} pictures and the names of the rest.`,
  ].filter(Boolean).join(' ')
  const problem = failed.length === 1 ? `${failed[0].name}: ${failed[0].error}` : `${failed.length} files could not be uploaded. ${failed[0]?.error}`
  return (
    <div role="group" aria-label="Added files" className="mb-2 space-y-2 px-1 pt-1">
      {items.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
          {items.map((a) => <AttachmentTile key={a.key} attachment={a} remove={() => remove(a.key)} />)}
        </ul>
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {busy ? (items.length ? `Uploading ${done} of ${items.length}…` : 'Opening…') : ready}
      </p>
      {failed.length > 0 && <p className="text-sm text-danger">{problem}</p>}
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
    </div>
  )
}

function AttachmentTile({ attachment: { name, state, error, preview }, remove }: { attachment: Attachment; remove: () => void }) {
  return (
    <li title={error ? `${name}: ${error}` : name} className={`${tile} group ${state === 'failed' ? 'border-danger-line! bg-danger-tint!' : ''}`}>
      {preview ? <img src={preview} alt={name} className={`size-full object-cover ${state === 'done' ? '' : 'opacity-40'}`} /> : <span>{extension(name)}</span>}
      {(state === 'uploading' || state === 'waiting') && (
        <Icon icon={LoaderCircleIcon} className="absolute size-4 animate-spin text-ink motion-reduce:animate-none" />
      )}
      {state === 'failed' && <Icon icon={CircleAlertIcon} className="absolute size-4 text-danger" />}
      <button
        type="button" aria-label={`Leave out ${name}`} onClick={remove}
        className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-solid text-on-solid opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
      >
        <Icon icon={XIcon} className="size-3" />
      </button>
    </li>
  )
}

/** The files in a message that was sent. */
export function SentFiles({ files }: { files: Attached[] }) {
  const shown = files.slice(0, files.length > 8 ? 7 : 8)
  return (
    <ul aria-label="Files" className="mb-2 ml-auto flex max-w-[85%] flex-wrap justify-end gap-2">
      {shown.map((f) => (
        <li key={f.id} title={f.name}>
          <a href={f.url} target="_blank" rel="noreferrer" className={tile}>
            {f.type.startsWith('image/') ? <img src={f.url} alt={f.name} loading="lazy" className="size-full object-cover" /> : extension(f.name)}
          </a>
        </li>
      ))}
      {files.length > shown.length && <li className={tile}>+{files.length - shown.length}</li>}
    </ul>
  )
}
