'use client'
import { AppWindowIcon, ArrowLeftIcon, FilesIcon, LayoutDashboardIcon, MessageCircleIcon, SquarePenIcon } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DocumentRecord } from '../core/content-store.js'
import type { EditTarget } from '../core/editing.js'
import type { Path } from '../core/paths.js'
import type { DocumentSummary } from '../server/summaries.js'
import { api } from './api.js'
import { Assistant } from './assistant.js'
import { buildStructure, type Tool } from './config.js'
import { Link, navigate, toolHref, useLocation, useStudio } from './context.js'
import { Dashboard } from './dashboard.js'
import { DocumentPane } from './document-pane.js'
import { hasChat, pagesOf, presentationHref, siteTool } from './locations.js'
import { OpenDocument } from './open-document.js'
import { type Page, SiteFrame } from './site-frame.js'
import { parseSegment } from './structure.js'
import { SummaryRow } from './summary-row.js'
import { Button, Icon, Loading } from './ui.js'
import { useApi, useSummary } from './use-data.js'

type Ref = { id: string; type: string }

export const assistantTool: Tool = { name: 'assistant', title: 'Assistant', icon: MessageCircleIcon, component: Workspace, perspective: false, options: { workspace: true } }
/** What it is without a key for Claude. */
export const dashboardTool: Tool = { ...assistantTool, title: 'Dashboard', icon: LayoutDashboardIcon }

/**
 * The chat, and the website next to it. They are two addresses of one component, so that the chat stays
 * as it is when the website opens or closes. Without a key for Claude there is a dashboard instead, and
 * the form of a document next to the website.
 */
export function Workspace({ tool }: { tool: Tool }) {
  const studio = useStudio()
  const { tools, schema, perspective, setPerspective, productionUrl, documentHref } = studio
  const draft = perspective === 'draft'
  const site = siteTool(tools)
  const home = tools.find((t) => t.name === assistantTool.name)
  const open = tool === site
  const search = useSearchParams()
  const path = search.get('preview') ?? site?.options.initial ?? '/'
  const { segments } = useLocation()
  const document = useMemo<(Ref & { params: Record<string, string> }) | null>(() => {
    if (!open || !segments[0]) return null
    const { id, params } = parseSegment(segments[0])
    return params.type ? { id, type: params.type, params } : null
  }, [open, segments[0]])
  const chat = hasChat(studio)

  const [page, setPage] = useState<Page | null>(null)
  /** On small screens the website takes the place of the chat. */
  const [siteInFront, setSiteInFront] = useState(true)
  const [bar, setBar] = useState<HTMLElement | null>(null)
  const [selected, setSelected] = useState<EditTarget | null>(null)
  const [focus, setFocus] = useState<{ path: Path; nonce: number }>()
  const [params, setParams] = useState<Record<string, string>>({})
  useEffect(() => setParams({}), [document?.id])
  useEffect(() => setSelected(null), [open, path])

  const href = (to: string, ref?: Ref | null) => presentationHref(site!, to, ref)
  /** What is clicked goes along with the next question, or opens its field. */
  const select = (target: EditTarget) => {
    if (chat) setSelected(target)
    else {
      navigate(href(path, target))
      setFocus({ path: target.path, nonce: Math.random() })
    }
    setSiteInFront(false)
  }
  const arrive = (next: Page | null, moved: boolean) => {
    setPage(next)
    // Another page shows its own document, unless the address already names one.
    if (next && (moved || !document)) navigate(href(next.path, next.main), { replace: true })
  }

  /** The page of a document: the one that is open when it is on there, or else its own. */
  const pageOf = useCallback(async ({ id, type }: Ref): Promise<string | null> => {
    const { draft } = await api<DocumentRecord>(`/documents/${encodeURIComponent(id)}`)
    const value = { ...draft, _id: id, _type: type }
    const own = productionUrl(value)
    if (open && page?.documents.some((d) => d.id === id) && (page.main?.id !== id || !own || own === page.path)) return page.path
    return pagesOf(studio, value, '')[0]?.href ?? null
  }, [studio, open, page, productionUrl])

  const changed = async (ref: Ref) => {
    if (!site) return
    const to = await pageOf(ref).catch(() => null)
    if (!to || (open && to === page?.path)) return
    if (!open) setSiteInFront(false)
    navigate(href(to, ref))
  }
  /** A document that is mentioned in the chat: its page next to the chat, or its form when it has none. */
  const openDocument = async (ref: Ref) => {
    const to = site && await pageOf(ref).catch(() => null)
    const form = documentHref(ref.type, ref.id)
    if (to?.startsWith('/')) { navigate(href(to, ref)); setSiteInFront(true) } else if (form) navigate(form)
  }

  const type = document && schema.getDocument(document.type)
  const views = useMemo(() => (document && type ? structureViews(studio, type.name, document.id) : []), [studio, type, document])
  const label = useSelectionLabel(selected)
  const name = chat ? 'Assistant' : 'Fields'

  return (
    <main className="flex min-h-0 min-w-0 flex-1">
      <section aria-label={chat ? 'Assistant' : open ? 'Editor' : 'Dashboard'} className={`@container flex min-h-0 min-w-0 flex-col ${open ? `max-lg:flex-1 lg:w-[42%] lg:max-w-[500px] lg:border-r lg:border-line ${siteInFront ? 'max-lg:hidden' : ''}` : 'flex-1'}`}>
        <header className={`flex h-14 shrink-0 items-center gap-2 px-3 ${open ? 'border-b border-line' : 'justify-end'}`}>
          {open ? <>
            <p className="min-w-0 flex-1 px-2 font-semibold">{name}</p>
            <span ref={setBar} className="flex" />
            <Button mode="bleed" icon={AppWindowIcon} onClick={() => setSiteInFront(true)} className="lg:hidden">Website</Button>
          </> : <span ref={setBar} className="flex" />}
        </header>
        {chat ? (
          <OpenDocument value={openDocument}>
            <Assistant
              beside={open ? { page: page?.path ?? path, ...(document && { document: { id: document.id, type: document.type } }) } : undefined}
              selected={selected && { target: selected, label }} onDeselect={() => setSelected(null)} bar={bar}
              onChanged={changed}
            />
          </OpenDocument>
        ) : !open ? <Dashboard /> : document && type ? (
          <>
            {page && page.documents.length > 1 && <Link href={href(page.path)} className="flex shrink-0 items-center gap-1.5 border-b border-line px-4 py-2 font-medium text-muted-foreground hover:bg-hover"><Icon icon={ArrowLeftIcon} />Everything on this page ({page.documents.length})</Link>}
            <DocumentPane
              key={document.id} id={document.id} type={type.name} singleton={false} views={views} focus={focus}
              params={{ ...document.params, ...params }} setParams={(patch) => setParams((p) => ({ ...p, ...patch }) as Record<string, string>)}
              backHref={href(path)}
              referenceHref={(t, id, template, language) => href(path, { id, type: t }).replace('?', `${template ? `,template=${template}` : ''}${language ? `,language=${language}` : ''}?`)}
              translationHref={(value) => href(productionUrl(value) ?? path, { id: value._id, type: value._type })}
            />
          </>
        ) : <PageDocuments page={page} draft={draft} onDrafts={() => setPerspective('draft')} href={(d) => href(path, d)} />}
      </section>
      {open && (
        <SiteFrame
          path={path} draft={draft} onPage={arrive} onSelect={select} onGo={(to) => navigate(href(to))}
          onClose={home && (() => navigate(toolHref(home)))}
          className={`motion-safe:animate-in motion-safe:slide-in-from-right-8 motion-safe:fade-in motion-safe:duration-200 ${siteInFront ? '' : 'max-lg:hidden'}`}
        />
      )}
      {open && siteInFront && <div className="fixed bottom-4 left-1/2 z-10 -translate-x-1/2 rounded-xl bg-raised p-1 shadow-pop lg:hidden"><Button mode="bleed" icon={chat ? MessageCircleIcon : SquarePenIcon} onClick={() => setSiteInFront(false)}>{name}</Button></div>}
    </main>
  )
}

/** What was clicked, in words: "Title of Hello world". */
function useSelectionLabel(target: EditTarget | null): string {
  const { schema } = useStudio()
  const summary = useSummary(target?.id)
  if (!target) return ''
  const type = schema.getDocument(target.type)
  const field = type?.fields.find((f) => f.name === target.path[0])
  const name = summary?.preview.title ?? type?.title ?? target.type
  return field ? `${field.type.title} of ${name}` : name
}

/** The same tabs as in the structure tool. */
function structureViews(studio: ReturnType<typeof useStudio>, type: string, id: string) {
  const structure = studio.tools.find((t) => t.options?.documentHref)
  return buildStructure({ defaultDocumentNode: structure?.options.defaultDocumentNode, structure: (S) => S.list() }, studio).defaultDocument(type, id).views
}

function PageDocuments({ page, draft, onDrafts, href }: { page: Page | null; draft: boolean; onDrafts: () => void; href: (d: DocumentSummary) => string }) {
  const { data } = useApi<{ items: DocumentSummary[] }>(page?.documents.length ? `/documents?ids=${page.documents.map((d) => d.id).join()}` : null, { live: true })
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <h2 className="flex items-center gap-2 px-5 pb-1 pt-5 font-semibold"><Icon icon={FilesIcon} />On this page</h2>
      {!draft ? <p className="px-5 py-2 text-muted-foreground">You are looking at the published site. <button type="button" className="text-link underline" onClick={onDrafts}>Switch to drafts</button> to edit it here.</p>
        : !page ? <Loading />
        : !page.documents.length ? <p className="px-5 py-2 text-muted-foreground">Nothing on this page can be clicked yet. A developer can add that with “editable”, see the manual of Iku.</p>
        : <ul className="space-y-px p-2.5">{data?.items.map((item) => <li key={item.id}><Link href={href(item)} className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-hover"><SummaryRow item={item} showType /></Link></li>)}</ul>}
    </div>
  )
}
