'use client'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DocumentRecord } from '../core/content-store.js'
import { previewed } from '../core/editing.js'
import { announceChange, api, type ApiError } from '../studio/api.js'
import { Mascot } from '../studio/mascot.js'

type Shown = Pick<DocumentRecord, 'id' | 'rev' | 'status' | 'hasChanges'>

// In a shadow root: the styles of the site do not reach it, and these do not reach the site.
const CSS = `
:host { all: initial; position: fixed; z-index: 2147483646; left: 0; right: 0; bottom: max(16px, env(safe-area-inset-bottom)); display: flex; justify-content: center; padding: 0 12px; pointer-events: none; }
* { box-sizing: border-box; }
.wrap { display: flex; flex-direction: column; align-items: center; gap: 8px; max-width: 100%; font: 500 14px/20px ui-sans-serif, system-ui, sans-serif; color: #f0efeb; -webkit-font-smoothing: antialiased; animation: in .25s ease-out; }
.bar, .problem { pointer-events: auto; background: #1f1f1d; border: 1px solid #3a3a36; box-shadow: 0 8px 30px rgb(0 0 0 / .28); }
.bar { display: flex; align-items: center; gap: 4px; padding: 5px; border-radius: 16px; max-width: 100%; }
.problem { max-width: 420px; padding: 10px 14px; border-radius: 12px; font-weight: 400; }
.state { display: flex; align-items: center; gap: 9px; padding: 0 10px 0 7px; white-space: nowrap; }
.state svg { width: 22px; height: 22px; display: block; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #e0a43c; }
.dot.live { background: #4fb783; }
a, button { all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; height: 34px; padding: 0 12px; border-radius: 11px; cursor: pointer; white-space: nowrap; }
a:hover, button:hover { background: #33332f; }
a:focus-visible, button:focus-visible { outline: 2px solid #f0efeb; outline-offset: 2px; }
.main { background: #f0efeb; color: #1c1c1a; }
.main:hover { background: #fff; }
.main:disabled { opacity: .6; cursor: default; }
.close { width: 34px; padding: 0; color: #b3b2ac; }
@keyframes in { from { opacity: 0; transform: translateY(12px); } }
@media (max-width: 420px) { .state svg { display: none; } a, button { padding: 0 10px; } }
@media (prefers-reduced-motion: reduce) { .wrap { animation: none; } }
@media print { :host { display: none; } }
`

/** Below the page while someone previews: whether it is online, and what they can do with it. `find` gives the document that the page is about. */
export function PreviewBar({ find }: { find: () => string | undefined }) {
  const router = useRouter()
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const host = useCallback((element: HTMLDivElement | null) => { if (element) setRoot(element.shadowRoot ?? element.attachShadow({ mode: 'open' })) }, [])
  const [id, setId] = useState<string>()
  const [path, setPath] = useState('/')
  const [shown, setShown] = useState<Shown | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()

  // The page can change without a new load.
  useEffect(() => {
    const look = () => { setId(find() ?? previewed(location.pathname)); setPath(location.pathname + location.search) }
    let timer: ReturnType<typeof setTimeout>
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(look, 100) })
    observer.observe(document.documentElement, { subtree: true, childList: true })
    look()
    return () => { observer.disconnect(); clearTimeout(timer) }
  }, [find])

  const latest = useRef<string>(undefined)
  latest.current = id
  const check = useCallback(async () => {
    if (!id) return setShown(null)
    const record = await api<DocumentRecord>(`/documents/${encodeURIComponent(id)}`).catch(() => null)
    if (latest.current === id) setShown(record && { id, rev: record.rev, status: record.status, hasChanges: record.hasChanges })
  }, [id])
  useEffect(() => { setProblem(undefined); void check() }, [check])
  useEffect(() => {
    const channel = new BroadcastChannel('iku:changed')
    channel.onmessage = () => void check()
    // Someone may have worked on it elsewhere, for example from Claude Code.
    const back = () => { if (document.visibilityState === 'visible') { router.refresh(); void check() } }
    document.addEventListener('visibilitychange', back)
    return () => { channel.close(); document.removeEventListener('visibilitychange', back) }
  }, [check, router])

  const publish = async () => {
    if (!shown) return
    setBusy(true)
    setProblem(undefined)
    try {
      // With the version that is on screen, so nobody publishes what they have not seen.
      await api(`/documents/${encodeURIComponent(shown.id)}/publish`, { method: 'POST', body: { rev: shown.rev } })
      announceChange()
    } catch (e) {
      const { status, message, details } = e as ApiError
      const markers = (details?.markers ?? []) as { level: string; path: unknown[]; message: string }[]
      const errors = markers.filter((m) => m.level === 'error').map((m) => [m.path.filter((p) => typeof p === 'string').join('.'), m.message].filter(Boolean).join(': '))
      setProblem(errors.length ? `Not published yet. ${errors.slice(0, 3).join('. ')}${errors.length > 3 ? `, and ${errors.length - 3} more` : ''}` : status === 409 && !details?.markers ? `Not published. ${message}` : message)
      router.refresh()
    }
    await check()
    setBusy(false)
  }

  const online = shown?.status === 'published'
  const waiting = !!shown && (!online || shown.hasChanges)
  // A page that was never published does not exist without the preview.
  const leave = `/api/cms/preview?off=1&path=${encodeURIComponent(shown && !online ? '/' : path)}`
  return (
    <div ref={host}>
      {root && createPortal(<>
        <style>{CSS}</style>
        <div className="wrap" role="region" aria-label="Preview">
          {problem && <div className="problem" role="alert">{problem}</div>}
          <div className="bar">
            <span className="state" role="status"><Mascot />{shown ? <><span className={`dot ${waiting ? '' : 'live'}`} />{!online ? 'Draft' : waiting ? 'Unpublished changes' : 'Published'}</> : 'Viewing drafts'}</span>
            <a href={shown ? `/admin/open/${encodeURIComponent(shown.id)}?edit=1` : '/admin'}>{shown ? 'Edit' : 'Open studio'}</a>
            {waiting && <button type="button" className="main" disabled={busy} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish'}</button>}
            <a className="close" href={leave} aria-label="Stop preview" title="Stop preview"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg></a>
          </div>
        </div>
      </>, root)}
    </div>
  )
}
