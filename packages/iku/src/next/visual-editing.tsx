'use client'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { type EditTarget, fieldKey, type PreviewMessage, type StudioMessage } from '../core/editing.js'
import { startCase } from '../core/names.js'
import { PreviewBar } from './preview-bar.js'

const ATTRIBUTE = 'data-cms-edit'
const read = (element: Element | null | undefined): EditTarget | null => { try { return JSON.parse(element?.getAttribute(ATTRIBUTE) ?? 'null') } catch { return null } }

/** What the page is about, when the site marks that with `data-cms-main`. */
const mainOf = () => read(document.querySelector(`[data-cms-main] [${ATTRIBUTE}], [data-cms-main][${ATTRIBUTE}]`))
const mainDocument = () => mainOf()?.id

// Styled inline, because it appears on sites whose CSS is not ours.
/** Only rendered while previewing. Shows new drafts as they are saved, and makes content clickable inside the presentation tool. `bar={false}` hides the bar with Edit and Publish, for sites with one of their own. */
export function VisualEditing({ bar = true }: { bar?: boolean } = {}) {
  const router = useRouter()
  const [embedded, setEmbedded] = useState<boolean>()
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number; field: string }>()
  /** From the studio around the page, as the website does not know the schema. */
  const [titles, setTitles] = useState<Record<string, string>>({})
  const overlays = useRef(true)

  useEffect(() => {
    setEmbedded(window.parent !== window)
    const channel = new BroadcastChannel('iku:changed')
    let timer: ReturnType<typeof setTimeout>
    channel.onmessage = () => { clearTimeout(timer); timer = setTimeout(() => router.refresh(), 50) }
    return () => { clearTimeout(timer); channel.close() }
  }, [router])

  useEffect(() => {
    if (!embedded) return
    const send = (message: PreviewMessage) => window.parent.postMessage(message, location.origin)

    let last = ''
    const report = () => {
      const targets = [...document.querySelectorAll(`[${ATTRIBUTE}]`)].flatMap((e) => read(e) ?? [])
      const documents = [...new Map(targets.map((t) => [t.id, { id: t.id, type: t.type }])).values()]
      const message: PreviewMessage = { source: 'iku-cms', kind: 'page', path: location.pathname + location.search, title: document.title, main: mainOf(), documents, fields: [...new Set(targets.map(fieldKey))] }
      if (JSON.stringify(message) !== last) { last = JSON.stringify(message); send(message) }
    }
    let timer: ReturnType<typeof setTimeout>
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(report, 100) })
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributeFilter: [ATTRIBUTE] })
    report()

    const targetOf = (e: Event) => (overlays.current && e.target instanceof Element ? e.target.closest(`[${ATTRIBUTE}]`) : null)
    const move = (e: Event) => {
      const element = targetOf(e)
      const target = read(element)
      if (!element || !target) return setBox(undefined)
      const { top, left, width, height } = element.getBoundingClientRect()
      setBox({ top, left, width, height, field: fieldKey(target) })
    }
    const click = (e: MouseEvent) => {
      const target = read(targetOf(e))
      // Alt+click follows links as usual.
      if (!target || e.altKey) return
      e.preventDefault()
      e.stopPropagation()
      send({ source: 'iku-cms', kind: 'edit', target })
    }
    const hide = () => setBox(undefined)
    const listen = (e: MessageEvent<StudioMessage>) => {
      if (e.origin !== location.origin || e.source !== window.parent || e.data?.source !== 'iku-cms') return
      if (e.data.kind === 'overlays') { overlays.current = e.data.on; hide(); last = ''; report() }
      if (e.data.kind === 'titles') setTitles(e.data.titles)
    }
    document.addEventListener('pointerover', move)
    document.addEventListener('click', click, true)
    document.addEventListener('scroll', hide, true)
    document.documentElement.addEventListener('pointerleave', hide)
    window.addEventListener('message', listen)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      document.removeEventListener('pointerover', move)
      document.removeEventListener('click', click, true)
      document.removeEventListener('scroll', hide, true)
      document.documentElement.removeEventListener('pointerleave', hide)
      window.removeEventListener('message', listen)
    }
  }, [embedded])

  if (embedded === false) return bar ? <PreviewBar find={mainDocument} /> : null
  // One thin line in a grey that shows on light and on dark sites.
  return box && (
    <div aria-hidden style={{ position: 'fixed', zIndex: 2147483647, pointerEvents: 'none', borderRadius: 4, outline: '1px solid rgb(128 128 124 / 0.8)', outlineOffset: 4, top: box.top, left: box.left, width: box.width, height: box.height }}>
      {/* As wide as the window. The space before the label shrinks when it would not fit. */}
      <div style={{ position: 'absolute', left: -box.left, width: '100vw', display: 'flex', ...(box.top > 26 ? { bottom: 'calc(100% + 5px)' } : { top: 0 }) }}>
        <span style={{ flex: `0 1 ${Math.max(0, box.left - 5)}px` }} />
        <span style={{ flex: 'none', whiteSpace: 'nowrap', padding: '0 5px', borderRadius: 4, background: 'rgb(28 28 26 / 0.75)', color: '#fff', font: '400 11px/16px system-ui, sans-serif' }}>{titles[box.field] ?? startCase(box.field.split('/').at(-1)!)}</span>
      </div>
    </div>
  )
}
