'use client'
import { ArrowLeftIcon, ChevronRightIcon, Columns2Icon, FolderIcon } from 'lucide-react'
import { Fragment, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { buildStructure, definePlugin, type Navigation, type Studio, type StructureOptions, type Tool } from './config.js'
import { Link, navigate, toolHref, useLocation, useStored, useStudio } from './context.js'
import { DocumentList } from './document-list.js'
import { DocumentPane } from './document-pane.js'
import { type ChildResult, type ComponentNode, findDocument, formatSegment, type ListNode, parseSegment, resolveChild, type Segment, type StructureNode, unwrap } from './structure.js'
import { Icon, Loading } from './ui.js'

/** Lists and forms, side by side. Pass `structure` to decide what editors see and in which order. */
export const structureTool = definePlugin((options: StructureOptions | void) => ({
  name: 'structure',
  tools: [{ name: options?.name ?? 'structure', title: options?.title ?? 'Structure', icon: options?.icon ?? Columns2Icon, component: StructureTool, options: { ...options, documentHref, navigation } }],
}))

function documentHref(tool: Tool, studio: Studio, type: string, id: string): string | null {
  const path = findDocument(buildStructure(tool.options, studio).root, type, id)
  return path && toolHref(tool, path.map((p) => encodeURIComponent(p)))
}

/** The first list, which the sidebar shows. */
function navigation(tool: Tool, studio: Studio): Navigation | null {
  const { root } = buildStructure(tool.options, studio)
  if (root.type !== 'list') return null
  return {
    title: root.title,
    items: root.items.map((item) => (item.type === 'divider' ? { divider: true, title: item.title } : { id: item.id, title: item.title, icon: item.icon ?? FolderIcon, href: toolHref(tool, [encodeURIComponent(item.id)]) })),
  }
}

export interface PaneRouter {
  params: Record<string, string>
  setParams: (patch: Record<string, string | undefined>) => void
  /** Address of the pane that opens to the right of this one. */
  childHref: (segment: Segment) => string
  /** Address with another document in this pane, or null when its place is fixed. */
  siblingHref: (id: string) => string | null
  /** The open child, if any. */
  child?: Segment
  /** True when the child is the last pane, so its row is the active one. */
  active: boolean
  backHref: string
  index: number
}

const COLLAPSED = 44
const MIN = { list: 288, documentList: 288, component: 288, document: 540 }
type Resolved = StructureNode | 'loading' | 'missing'

function StructureTool({ tool }: { tool: Tool }) {
  const studio = useStudio()
  const { segments: raw } = useLocation()
  const joined = raw.join('/')
  const { root, defaultDocument } = useMemo(() => buildStructure(tool.options, studio), [tool, studio.schema, studio.currentUser])

  // Children may be loaded with a promise. Results are kept, so a pane is resolved once per address.
  const cache = useRef(new Map<string, Exclude<ChildResult, Promise<unknown>> | Promise<unknown>>())
  const [, refresh] = useState(0)
  useMemo(() => cache.current.clear(), [root])
  const segments = useMemo(() => joined.split('/').filter(Boolean).map(parseSegment), [joined])
  const panes: Resolved[] = [root]
  for (let i = 0; i < segments.length; i++) {
    const parent = panes[i]
    if (typeof parent === 'string') break
    const key = segments.slice(0, i + 1).map((s) => `${s.id},${s.params.type ?? ''}`).join('/')
    if (!cache.current.has(key)) {
      const child = resolveChild(parent, segments[i], studio, defaultDocument)
      cache.current.set(key, child)
      const settle = (value: any) => { cache.current.set(key, value); refresh((n) => n + 1) }
      if (child instanceof Promise) child.then(settle, (error) => { console.error('structure child failed', error); settle(undefined) })
    }
    const child = cache.current.get(key)
    panes.push(child instanceof Promise ? 'loading' : child ? unwrap(child as StructureNode) : 'missing')
  }

  const href = (list: Segment[]) => toolHref(tool, list.map(formatSegment))
  const router = (index: number): PaneRouter => ({
    index, params: segments[index - 1]?.params ?? {}, child: segments[index], active: index === panes.length - 2,
    setParams: (patch) => navigate(href(segments.map((s, i) => (i === index - 1 ? { ...s, params: { ...s.params, ...patch } as Record<string, string> } : s))), { replace: true }),
    childHref: (segment) => href([...segments.slice(0, index), segment]),
    siblingHref: (id) => {
      const parent = panes[index - 1]
      const { type } = segments[index - 1]?.params ?? {}
      return typeof parent === 'string' || parent?.type === 'list' ? null : href([...segments.slice(0, index - 1), { id, params: { ...(type && { type }) } }])
    },
    backHref: href(segments.slice(0, Math.max(0, index - 1))),
  })

  const container = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(container.current!)
    return () => observer.disconnect()
  }, [])
  const [stored, store] = useStored<string>('pane-widths', '{}')
  const widths = useMemo<Record<string, number>>(() => { try { return JSON.parse(stored) } catch { return {} } }, [stored])
  const [forced, setForced] = useState<number | null>(null)
  const [maximized, setMaximized] = useState(false)
  useEffect(() => { setForced(null); if (segments.length < 2) setMaximized(false) }, [joined, segments.length])

  const kindOf = (pane: Resolved) => (typeof pane === 'string' ? 'document' : pane.type)
  const last = panes.length - 1
  // The sidebar already has the first list.
  const first = last > 0 && root.type === 'list' ? 1 : 0
  const narrow = width > 0 && width < 640
  // The pane that was clicked open and the last one come first; the rest open while there is room.
  const open = new Set<number>()
  if (narrow || maximized) open.add(last)
  else {
    let room = width || 4000
    for (const i of [...new Set([last, ...(forced === null ? [] : [forced]), ...panes.map((_, n) => last - n)])].filter((n) => n >= first)) {
      const need = i === last || kindOf(panes[i]) === 'document' ? MIN[kindOf(panes[i])] : widths[panePath(segments, i)] ?? MIN[kindOf(panes[i])]
      if (i !== last && room - need < (panes.length - first - open.size - 1) * COLLAPSED) continue
      open.add(i)
      room -= need
    }
  }

  return (
    <main ref={container} className="flex min-w-0 flex-1 bg-bg">
      {panes.map((pane, i) => {
        const key = panePath(segments, i)
        const kind = kindOf(pane)
        const title = typeof pane === 'string' ? '' : pane.title ?? ''
        if (!open.has(i)) {
          return narrow || maximized || i < first ? null : (
            <button key={`${key}:closed`} type="button" onClick={() => setForced(i)} aria-label={`Expand ${title || 'pane'}`} className="flex w-11 shrink-0 items-start justify-center border-r border-line pt-5 font-semibold hover:bg-hover">
              <span className="[writing-mode:vertical-rl]">{title || 'Document'}</span>
            </button>
          )
        }
        const grows = kind === 'document' || kind === 'component' || narrow
        const paneRouter = router(i)
        return (
          <Fragment key={key}>
            <div className={`relative flex min-w-0 flex-col ${grows ? 'flex-1' : 'shrink-0'} ${i < last ? 'border-r border-line' : grows ? '' : 'border-r border-line'}`} style={grows ? undefined : { width: widths[key] ?? 288 }}>
              {pane === 'loading' ? <Loading />
                : pane === 'missing' ? <MissingPane router={paneRouter} />
                : pane.type === 'list' ? <ListPane node={pane} router={paneRouter} />
                : pane.type === 'documentList' ? <DocumentList node={pane} router={paneRouter} />
                : pane.type === 'component' ? <ComponentPane node={pane} router={paneRouter} />
                : (
                  <DocumentPane
                    key={`${pane.schemaType}:${pane.documentId}`} id={pane.documentId} type={pane.schemaType} singleton={pane.singleton ?? false} views={pane.views}
                    params={paneRouter.params} setParams={paneRouter.setParams} backHref={paneRouter.backHref}
                    referenceHref={(type, id, template, language) => paneRouter.childHref({ id, params: { type, ...(template && { template }), ...(language && { language }) } })}
                    translationHref={(document) => paneRouter.siblingHref(document._id) ?? paneRouter.childHref({ id: document._id, params: { type: document._type } })}
                    maximized={maximized} onMaximize={narrow ? undefined : () => setMaximized(!maximized)}
                  />
                )}
            </div>
            {!grows && <Resizer onResize={(w) => store(JSON.stringify({ ...widths, [key]: w }))} />}
          </Fragment>
        )
      })}
    </main>
  )
}
const panePath = (segments: Segment[], index: number) => `/${segments.slice(0, index).map((s) => s.id).join('/')}`

function Resizer({ onResize }: { onResize: (width: number) => void }) {
  const start = (e: PointerEvent<HTMLDivElement>) => {
    const handle = e.currentTarget
    const left = handle.previousElementSibling!.getBoundingClientRect().left
    const move = (m: globalThis.PointerEvent) => onResize(Math.round(Math.min(640, Math.max(220, m.clientX - left))))
    handle.setPointerCapture(e.pointerId)
    handle.addEventListener('pointermove', move)
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true })
  }
  return <div aria-hidden onPointerDown={start} className="z-10 -mx-1 w-[9px] shrink-0 cursor-ew-resize touch-none bg-line opacity-0 transition-opacity hover:opacity-20 active:opacity-20" />
}

export function PaneHeader({ title, router, actions, children }: { title: ReactNode; router?: PaneRouter; actions?: ReactNode; children?: ReactNode }) {
  return (
    <header className="shrink-0 border-b border-line">
      <div className="flex h-14 items-center gap-1 px-3">
        {router && router.index > 0 && <Link href={router.backHref} aria-label="Back" className="rounded-lg p-1.5 hover:bg-hover sm:hidden"><Icon icon={ArrowLeftIcon} className="size-5" /></Link>}
        <h1 className="min-w-0 flex-1 truncate px-2 font-semibold">{title}</h1>
        {actions}
      </div>
      {children}
    </header>
  )
}

/** Row colours: strongest for what is open now, lighter for the way that led there. */
export const rowClass = (state: 'active' | 'open' | false) =>
  `flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 ${state === 'active' ? 'bg-pressed text-ink' : state === 'open' ? 'bg-hover text-soft' : 'text-soft hover:bg-hover'}`

function ListPane({ node, router }: { node: ListNode; router: PaneRouter }) {
  return (
    <>
      <PaneHeader title={node.title} router={router} />
      <ul className="min-h-0 flex-1 space-y-px overflow-y-auto p-2">
        {node.items.map((item, i) => {
          if (item.type === 'divider') {
            return item.title
              ? <li key={i} className="flex items-center gap-4 pb-1 pt-3"><h2 className="pl-2 font-semibold text-muted-foreground">{item.title}</h2><hr className="flex-1 border-line" /></li>
              : <li key={i} className="py-2"><hr className="border-line" /></li>
          }
          const isOpen = router.child?.id === item.id
          return (
            <li key={item.id}>
              <Link href={router.childHref({ id: item.id, params: {} })} aria-current={isOpen ? 'page' : undefined} className={rowClass(isOpen && (router.active ? 'active' : 'open'))}>
                <span className="grid size-5 place-items-center"><Icon icon={item.icon ?? FolderIcon} /></span>
                <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
                <Icon icon={ChevronRightIcon} className="size-4 opacity-50" />
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function ComponentPane({ node, router }: { node: ComponentNode; router: PaneRouter }) {
  const Component = node.component
  return <><PaneHeader title={node.title} router={router} /><div className="min-h-0 flex-1 overflow-y-auto"><Component options={node.options ?? {}} router={router} /></div></>
}

const MissingPane = ({ router }: { router: PaneRouter }) => (
  <><PaneHeader title="Not found" router={router} /><p className="p-5 text-muted-foreground">This part of the address does not lead anywhere. <Link href={router.backHref} className="text-link underline">Go back</Link></p></>
)
