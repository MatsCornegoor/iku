'use client'
import { ExternalLinkIcon, MonitorIcon, RotateCwIcon, SmartphoneIcon, XIcon } from 'lucide-react'
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import type { EditTarget, PreviewMessage, StudioMessage } from '../core/editing.js'
import { Switch } from '../ui/switch.js'
import { useStudio } from './context.js'
import { titlesOf } from './field-titles.js'
import { IconButton } from './ui.js'

export type Page = Extract<PreviewMessage, { kind: 'page' }>
const frameUrl = (path: string, draft: boolean) => `/api/cms/preview?${draft ? '' : 'off=1&'}path=${encodeURIComponent(path)}`

/** The website itself, with its address. Reports which page it shows and what is clicked in it. */
export function SiteFrame({ path, draft, onPage, onSelect, onGo, onClose, className }: {
  path: string; draft: boolean
  /** `moved` when the page is not the one that was asked for, or null while another one loads. */
  onPage: (page: Page | null, moved: boolean) => void
  onSelect: (target: EditTarget) => void
  onGo: (path: string) => void
  onClose?: () => void
  className: string
}) {
  const { schema } = useStudio()
  const frame = useRef<HTMLIFrameElement>(null)
  const [src, setSrc] = useState(() => frameUrl(path, draft))
  const [page, setPage] = useState<Page>()
  const [overlays, setOverlays] = useState(true)
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop')
  const tell = useRef({ onPage, onSelect, schema })
  tell.current = { onPage, onSelect, schema }

  // The address follows the frame; the frame only reloads when someone asks for another page here.
  const shown = useRef(path)
  const known = useRef(false)
  const load = useCallback((next: string, withDrafts: boolean) => {
    shown.current = next
    known.current = false
    setPage(undefined)
    tell.current.onPage(null, false)
    setSrc(`${frameUrl(next, withDrafts)}&t=${Date.now()}`)
  }, [])
  useEffect(() => { if (path !== shown.current) load(path, draft) }, [path, draft, load])
  const wasDraft = useRef(draft)
  useEffect(() => { if (wasDraft.current !== draft) { wasDraft.current = draft; load(shown.current, draft) } }, [draft, load])

  const send = (message: StudioMessage) => frame.current?.contentWindow?.postMessage(message, location.origin)
  useEffect(() => {
    const receive = (e: MessageEvent<PreviewMessage>) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow || e.data?.source !== 'iku-cms') return
      const message = e.data
      if (message.kind === 'edit') return tell.current.onSelect(message.target)
      const moved = message.path !== shown.current
      shown.current = message.path
      known.current = true
      setPage(message)
      tell.current.onPage(message, moved)
      // Missing in a page that was opened before an update of Iku.
      if (message.fields) send({ source: 'iku-cms', kind: 'titles', titles: titlesOf(tell.current.schema, message.fields) })
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])
  const setOverlay = (on: boolean) => { setOverlays(on); send({ source: 'iku-cms', kind: 'overlays', on }) }

  const go = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const text = String(new FormData(e.currentTarget).get('path')).trim()
    const next = text.startsWith('/') ? text : `/${text}`
    load(next, draft)
    onGo(next)
  }

  return (
    <section aria-label="Website" className={`flex min-h-0 min-w-0 flex-1 flex-col ${className}`}>
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-3">
        <label className={`flex items-center gap-2 rounded-full px-2 py-1 font-medium ${overlays && draft ? 'bg-hover' : 'text-muted-foreground'}`} title="Click something in the page to change it. Hold Alt to follow links.">
          <Switch checked={overlays && draft} disabled={!draft} onCheckedChange={setOverlay} />Select
        </label>
        <form onSubmit={go} className="relative min-w-0 flex-1">
          <input key={page?.path ?? path} name="path" aria-label="Page address" defaultValue={page?.path ?? path} spellCheck={false} className="control control-small rounded-full! px-4! text-center" />
        </form>
        <IconButton label="Refresh page" icon={RotateCwIcon} onClick={() => load(shown.current, draft)} />
        <IconButton label={viewport === 'desktop' ? 'Phone width' : 'Full width'} icon={viewport === 'desktop' ? SmartphoneIcon : MonitorIcon} onClick={() => setViewport(viewport === 'desktop' ? 'mobile' : 'desktop')} className="max-lg:hidden" />
        <IconButton label="Open page in a new tab" icon={ExternalLinkIcon} onClick={() => window.open(draft ? frameUrl(shown.current, true) : shown.current)} />
        {onClose && <IconButton label="Close website" icon={XIcon} onClick={onClose} />}
      </header>
      <div className="flex min-h-0 flex-1 justify-center bg-backdrop">
        <iframe
          ref={frame} src={src} title="Website" onLoad={() => overlays || setOverlay(false)}
          className={`h-full bg-white ${viewport === 'mobile' ? 'my-3 h-[calc(100%-24px)] w-[390px] rounded-xl shadow-pop' : 'w-full'}`}
        />
      </div>
    </section>
  )
}
