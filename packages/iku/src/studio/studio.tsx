'use client'
import { ChevronsUpDownIcon, ExternalLinkIcon, LogOutIcon, MenuIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, SearchIcon, SettingsIcon } from 'lucide-react'
import { Fragment, type ReactNode, useEffect, useMemo, useState } from 'react'
import { pathFor, type ResolvedConfig } from '../core/config.js'
import { loadPart } from '../core/plugins.js'
import type { Perspective } from '../core/query.js'
import type { CurrentUser } from '../core/schema/index.js'
import type { DocumentSummary } from '../server/summaries.js'
import { Mascot } from './mascot.js'
import { api } from './api.js'
import { forgetChat } from './chat.js'
import { type Navigation as NavigationList, resolveStudio, type StudioConfig, type Tool } from './config.js'
import { BASE, Chain, Link, navigate, StudioContext, type StudioState, toolHref, useLocation, useStored, useStudio } from './context.js'
import { defaults } from './defaults.js'
import { OPEN, OpenPreview } from './open-preview.js'
import { Settings, SETTINGS, useScheme } from './settings.js'
import { SummaryRow } from './summary-row.js'
import { Avatar, Dialog, Icon, IconButton, type IconType, Loading, Menu, ToastProvider, Tooltip, Select, StatusDot, useToast } from './ui.js'
import { useApi, useDebounced } from './use-data.js'
import { saveAll } from './use-document.js'
import { assistantTool, dashboardTool } from './workspace.js'

interface StudioProps { user: CurrentUser; dev?: boolean; assistant?: boolean }
/** Makes the studio component for a content model. Export it from a file that starts with 'use client'. */
export function createStudio(cms: ResolvedConfig, config: StudioConfig = {}) {
  const withDefaults: StudioConfig = { ...config, plugins: [defaults(), ...(config.plugins ?? [])] }
  if (cms.plugins.some((p) => p.studio)) return createStudioWithPlugins(cms, withDefaults)
  return function Studio({ user, dev = false, assistant = false }: StudioProps) {
    return <StudioRoot cms={cms} config={withDefaults} user={user} dev={dev} assistant={assistant} />
  }
}

/** Plugins in `iku.config.ts` have their screens in files that only the browser loads, so the studio waits for those. */
function createStudioWithPlugins(cms: ResolvedConfig, config: StudioConfig) {
  let loading: Promise<StudioConfig> | undefined
  const load = async (): Promise<StudioConfig> => {
    const parts = await Promise.all(cms.plugins.map(async ({ name, studio }) => {
      try { return { name, ...(studio && await loadPart(studio)) } } catch (error) { throw new Error(`The studio part of the plugin "${name}" failed: ${error instanceof Error ? error.message : error}`, { cause: error }) }
    }))
    // Last, so that the lists of the site itself stay on top.
    return { ...config, plugins: [...config.plugins!, ...parts] }
  }
  return function Studio({ user, dev = false, assistant = false }: StudioProps) {
    const [complete, setComplete] = useState<StudioConfig>()
    const [scheme] = useScheme()
    useEffect(() => { (loading ??= load()).then(setComplete, (error) => setComplete(() => { throw error })) }, [])
    return complete ? <StudioRoot cms={cms} config={complete} user={user} dev={dev} assistant={assistant} /> : <div className="studio min-h-dvh" data-scheme={scheme}>{/* Only when it takes a while. */}<div className="animate-in fade-in-0 fill-mode-both delay-500"><Loading /></div></div>
  }
}

/** The whole studio: applies the configuration, then shows the tool named in the address. */
function StudioRoot({ cms, config, user, dev, assistant }: { cms: ResolvedConfig; config: StudioConfig; user: CurrentUser; dev: boolean; assistant: boolean }) {
  const studio = useMemo(() => {
    const resolved = resolveStudio(cms, config, user, pathFor, dev)
    return assistant ? resolved : { ...resolved, tools: resolved.tools.map((t) => (t === assistantTool ? dashboardTool : t)) }
  }, [cms, config, user, dev, assistant])
  const [perspective, setPerspective] = useState<Perspective>('draft')
  const [scheme] = useScheme()
  const { tool: name } = useLocation()
  // Without a tool in the address the first one is shown.
  const tool = name ? studio.tools.find((t) => t.name === name) : studio.tools[0]

  const state = useMemo<StudioState>(() => ({
    ...studio, assistant, perspective, setPerspective,
    documentHref: (type, id) => {
      for (const t of studio.tools) { const href = t.options?.documentHref?.(t, studio, type, id); if (href) return href }
      return null
    },
  }), [studio, assistant, perspective])

  // On the way to the website, so without the studio around it.
  if (name === OPEN) return <StudioContext value={state}><OpenPreview /></StudioContext>
  return (
    <StudioContext value={state}>
      <div className="studio isolate" data-scheme={scheme}>
        <ToastProvider>
          <Chain components={studio.components.layout}>
            <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
              <Chain components={studio.components.navbar}><Navbar activeTool={tool} /></Chain>
              <div className="flex min-h-0 min-w-0 flex-1">
                {name === SETTINGS ? <Settings /> : tool ? <tool.component key={tool.options?.workspace ? 'workspace' : tool.name} tool={tool} />
                  : <main className="m-auto p-8 text-center"><h1 className="mb-2 text-2xl font-bold">Tool not found</h1><p className="text-muted-foreground">There is no tool called “{name}”. <Link href={BASE} className="text-link underline">Go to the start</Link></p></main>}
              </div>
            </div>
          </Chain>
        </ToastProvider>
      </div>
    </StudioContext>
  )
}

/** The sidebar. On a phone it is a bar at the top, with the same things in a menu. */
function Navbar({ activeTool }: { activeTool?: Tool }) {
  const { title, logo: file, icon, components } = useStudio()
  const [searching, setSearching] = useState(false)
  const [drawer, setDrawer] = useState(false)
  // Only next to the content: the menu on a phone always has its texts.
  const [width, setWidth] = useStored<'wide' | 'narrow'>('sidebar', 'wide')
  const narrow = width === 'narrow'
  useEffect(() => {
    const open = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !e.defaultPrevented) { e.preventDefault(); setSearching(true) } }
    window.addEventListener('keydown', open)
    return () => window.removeEventListener('keydown', open)
  }, [])
  // A logo usually has the name in it, so the title is only its description.
  const logo = file ? <img src={file} alt={title} className={`h-7 max-w-36 object-contain ${narrow ? 'md:max-w-9' : ''}`} /> : <>{icon ? <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-solid text-on-solid"><Icon icon={icon} /></span> : <Mascot className="size-7" />}<span className={`truncate text-base font-semibold ${narrow ? 'md:hidden' : ''}`}>{title}</span></>
  const search = () => { setDrawer(false); setSearching(true) }
  return (
    <nav aria-label="Studio" className={`flex shrink-0 flex-col bg-backdrop max-md:border-b max-md:border-line md:border-r md:border-line md:transition-[width] md:duration-150 motion-reduce:transition-none ${narrow ? 'md:w-[61px]' : 'md:w-60'}`}>
      <div className={`flex h-14 shrink-0 items-center gap-2 px-3 ${narrow ? 'md:h-auto md:flex-col md:pb-2 md:pt-4' : 'md:h-16'}`}>
        <IconButton label="Open menu" icon={MenuIcon} className="md:hidden" onClick={() => setDrawer(true)} />
        <Link href={BASE} aria-label={title} className={`flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden rounded-md ${narrow ? 'md:size-9 md:flex-none md:justify-center' : 'md:pl-1'}`}><Chain components={components.logo}>{logo}</Chain></Link>
        <span className="flex md:hidden"><UserMenu /></span>
        <IconButton label={narrow ? 'Expand menu' : 'Collapse menu'} icon={narrow ? PanelLeftOpenIcon : PanelLeftCloseIcon} aria-expanded={!narrow} onClick={() => setWidth(narrow ? 'wide' : 'narrow')} className="max-md:hidden" />
      </div>
      <div className="hidden min-h-0 flex-1 md:flex"><Navigation activeTool={activeTool} narrow={narrow} onSearch={search} footer={<UserMenu row={narrow ? 'narrow' : 'wide'} />} /></div>
      {searching && <SearchDialog onClose={() => setSearching(false)} />}
      {drawer && (
        <Dialog global title={title} onClose={() => setDrawer(false)}>
          <div className="-mx-3 -my-1"><Navigation activeTool={activeTool} onSearch={search} onNavigate={() => setDrawer(false)} /></div>
        </Dialog>
      )}
    </nav>
  )
}

/** Search, the content of tools that have a list to show here, and the other tools. */
function Navigation({ activeTool, narrow = false, onSearch, onNavigate, footer }: { activeTool?: Tool; narrow?: boolean; onSearch: () => void; onNavigate?: () => void; footer?: ReactNode }) {
  const studio = useStudio()
  const { tools, components } = studio
  const { tool: name, segments } = useLocation()
  const lists = useMemo(() => new Map<Tool, NavigationList | null>(tools.map((t) => [t, t.options?.navigation?.(t, studio) ?? null])), [tools, studio.schema, studio.currentUser])
  const open = segments[0]?.split(',')[0]
  const link = (t: Tool) => <li key={t.name}><NavLink narrow={narrow} href={toolHref(t)} icon={t.icon} active={t === activeTool || (t === home && !!activeTool?.options?.workspace)} onClick={onNavigate}>{t.title}</NavLink></li>
  const home = tools[0] && !lists.get(tools[0]) ? tools[0] : undefined
  // The website opens from the assistant, unless a project left that out.
  const switchable = !!activeTool && activeTool.perspective !== false
  const others = tools.filter((t) => t !== home && !lists.get(t) && !(home?.options?.workspace && t.options?.workspace))
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-3 pb-3">
      <Tooltip text={narrow && 'Search'} side="right">
        <button type="button" onClick={onSearch} aria-label="Search (Ctrl K)" className={`mb-3 flex h-9 shrink-0 items-center gap-2.5 rounded-lg border border-line bg-bg text-muted-foreground hover:border-field-line-hover ${narrow ? 'w-9 justify-center' : 'w-full px-2.5'}`}><Icon icon={SearchIcon} />{!narrow && <>Search<kbd className="ml-auto font-sans text-xs text-faint">Ctrl K</kbd></>}</button>
      </Tooltip>
      {home && <ul>{link(home)}</ul>}
      {[...lists].map(([t, list]) => list && (
        <Fragment key={t.name}>
          <h2 className={narrow ? 'mx-2 my-2 h-px shrink-0 overflow-hidden bg-line text-transparent' : 'px-2.5 pb-1 pt-4 text-xs font-medium text-muted-foreground'}>{list.title || t.title}</h2>
          <ul className="space-y-0.5">
            {/* Lines without a title are for the list itself. Here they would only be gaps between the items. */}
            {list.items.map((item, i) => 'divider' in item
              ? item.title && !narrow && <li key={i} className="px-2.5 pb-1 pt-3.5 text-xs font-medium text-muted-foreground">{item.title}</li>
              : <li key={item.id}><NavLink narrow={narrow} href={item.href} icon={item.icon} active={name === t.name && open === encodeURIComponent(item.id)} onClick={onNavigate}>{item.title}</NavLink></li>)}
          </ul>
        </Fragment>
      ))}
      {/* Below a second list they would seem to belong to it. */}
      {others.length > 0 && <div className={[...lists.values()].filter(Boolean).length > 1 ? 'mt-4' : 'mt-0.5'}><Chain components={components.toolMenu} props={{ tools: others, activeTool }}><ul className="space-y-0.5">{others.map(link)}</ul></Chain></div>}
      {/* The switch comes first: it is not always there, and the user should stay in place. */}
      {(footer || switchable) && (
        <div className="mt-auto shrink-0 pt-5">
          <div className="flex flex-col gap-0.5 border-t border-line pt-3">
            {switchable && <PerspectiveMenu narrow={narrow} />}
            {footer}
          </div>
        </div>
      )}
    </div>
  )
}

/** Every line of the sidebar, so that they all have the same height and their icons are below each other. */
const row = (narrow: boolean) => `flex h-8 items-center gap-2.5 rounded-lg font-medium max-md:h-10 text-soft hover:bg-hover hover:text-ink ${narrow ? 'w-9 justify-center' : 'w-full px-2.5'}`

const NavLink = ({ href, icon, active, narrow, onClick, children }: { href: string; icon?: IconType; active: boolean; narrow: boolean; onClick?: () => void; children: string }) => (
  <Tooltip text={narrow && children} side="right">
    <Link href={href} onClick={onClick} aria-label={narrow ? children : undefined} aria-current={active ? 'page' : undefined} className={`${row(narrow)} ${active ? 'bg-pressed! text-ink' : ''}`}>
      {icon ? <Icon icon={icon} className="size-4 opacity-80" /> : narrow && children[0]}{!narrow && <span className="truncate">{children}</span>}
    </Link>
  </Tooltip>
)

const DOTS: Record<Perspective, IconType> = {
  draft: () => <span className="grid size-4 place-items-center"><StatusDot status="draft" /></span>,
  published: () => <span className="grid size-4 place-items-center"><StatusDot status="published" /></span>,
}
function PerspectiveMenu({ narrow }: { narrow: boolean }) {
  const { perspective, setPerspective } = useStudio()
  const name = perspective === 'draft' ? 'Drafts' : 'Published'
  return (
    <Menu
      side="top-start"
      items={([['draft', 'Drafts'], ['published', 'Published']] as [Perspective, string][]).map(([value, label]) => ({
        label, icon: DOTS[value], selected: value === perspective, onSelect: () => setPerspective(value),
      }))}
      trigger={(p) => (
        <button type="button" {...p} title="Which version of the content you see" aria-label={`Perspective: ${name}`} className={row(narrow)}>
          <span className="grid size-4 shrink-0 place-items-center"><StatusDot status={perspective} /></span>
          {!narrow && <><span className="flex-1 truncate text-left">{name}</span><Icon icon={ChevronsUpDownIcon} className="size-3.5 opacity-60" /></>}
        </button>
      )}
    />
  )
}

function SearchDialog({ onClose }: { onClose: () => void }) {
  const { schema, documentHref } = useStudio()
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const query = new URLSearchParams({ limit: '30', search: useDebounced(search, 150), type: type || schema.documentTypes.map((t) => t.name).join() })
  const { data, error } = useApi<{ items: DocumentSummary[]; total: number }>(`/documents?${query}`)
  return (
    <Dialog global title="Search" onClose={onClose}>
      <div className="mb-3 flex gap-2">
        <input autoFocus type="search" className="control" aria-label="Search all documents" placeholder="Search all documents" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Document type" className="w-auto" options={[{ value: '', label: 'All types' }, ...schema.documentTypes.map((t) => ({ value: t.name, label: t.title }))]} value={type} onChange={setType} />
      </div>
      {error && <p className="text-danger">{error.message}</p>}
      {data?.items.length === 0 && <p className="py-8 text-center text-muted-foreground">No documents match “{search}”</p>}
      <ul className="-mx-2">
        {data?.items.map((item) => {
          const href = documentHref(item.type, item.id)
          return <li key={item.id}>{href && <Link href={href} onClick={onClose} className="flex items-center gap-2 rounded-md p-2 hover:bg-hover"><SummaryRow item={item} showType showLanguage /></Link>}</li>
        })}
      </ul>
    </Dialog>
  )
}

/** An avatar, or a line in the sidebar. */
function UserMenu({ row: size }: { row?: 'wide' | 'narrow' }) {
  const { currentUser: user } = useStudio()
  const toast = useToast()
  const signOut = async () => {
    if (!(await saveAll())) { toast('Your latest changes could not be saved, so you are still signed in. Look at the open document to see why.', 'danger'); return }
    try { await api('/auth/logout', { method: 'POST' }) } catch (error) { toast((error as Error).message, 'danger'); return }
    // Not before: someone who is still signed in goes on with the conversation.
    forgetChat(user.id)
    window.location.assign(`${BASE}/login`)
  }
  return (
    <Menu
      side={size ? 'top-start' : 'bottom-end'}
      trigger={(p) => <button type="button" {...p} aria-label="User menu" className={size ? row(size === 'narrow') : 'rounded-full'}>
        {/* Wider than an icon, but with its middle on the same line. */}
        <span className={size ? '-mx-1 flex shrink-0' : 'contents'}><Avatar name={user.name} /></span>{size === 'wide' && <span className="truncate">{user.name}</span>}
      </button>}
      header={<div className="flex items-center gap-3">
        <Avatar large name={user.name} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2"><span className="truncate font-medium">{user.name}</span><span className="rounded-full border border-line px-1.5 text-[11px]/4 text-muted-foreground">{user.role === 'admin' ? 'Admin' : 'Editor'}</span></p>
          <p className="truncate text-xs/5 text-muted-foreground" title={user.email}>{user.email}</p>
        </div>
      </div>}
      items={[
        { label: 'Settings', icon: SettingsIcon, onSelect: () => navigate(toolHref(SETTINGS)) },
        { label: 'View site', icon: ExternalLinkIcon, onSelect: () => void window.open('/') },
        'divider',
        { label: 'Sign out', icon: LogOutIcon, onSelect: signOut },
      ]}
    />
  )
}
