'use client'
import { CheckIcon, FileIcon, FilmIcon, LayoutGridIcon, ListIcon, MusicIcon, SearchIcon, Trash2Icon, UploadIcon, XIcon } from 'lucide-react'
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import type { Asset, AssetDetails, MediaQuery } from '../core/media-store.js'
import { api, formatSize, upload } from './api.js'
import { useStored } from './context.js'
import { DeleteFiles, MediaDetails, nameOf, TagPicker } from './media-details.js'
import { Button, Icon, IconButton, type IconType, Notice, Select, useToast } from './ui.js'
import { rememberAsset, useApi, useDebounced } from './use-data.js'

const PAGE = 60
/** What the server gives at most. */
const MOST = 1000

type Filters = Required<Pick<MediaQuery, 'order'>> & { kind: string; show: string; shape: string }
const ALL: Filters = { kind: '', show: '', shape: '', order: 'newest' }
const CHOICES = {
  kind: [['', 'All types'], ['image', 'Images'], ['video', 'Video'], ['audio', 'Audio'], ['document', 'Documents']],
  show: [['', 'Used or not'], ['used', 'In use'], ['unused', 'Not in use'], ['no-alt', 'No alternative text'], ['no-tags', 'No tags']],
  shape: [['', 'Any shape'], ['landscape', 'Landscape'], ['portrait', 'Portrait'], ['square', 'Square']],
  order: [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['name', 'Name, A to Z'], ['-name', 'Name, Z to A'], ['largest', 'Largest first'], ['smallest', 'Smallest first']],
} as const
const LABELS = { kind: 'Type', show: 'Use', shape: 'Shape', order: 'Sort' }

/**
 * All files, to manage them or, with `onPick`, to choose one for a field. A click on one shows
 * its details. Only the checkbox selects, and with Shift also everything in between.
 */
export function MediaBrowser({ kind, onPick, title }: { kind?: 'image' | 'file'; onPick?: (asset: Asset) => void; title?: string }) {
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(ALL)
  const [limit, setLimit] = useState(PAGE)
  const [view, setView] = useStored<'grid' | 'list'>('media.view', 'grid')
  const [selected, setSelected] = useState<string[]>([])
  const [opened, setOpened] = useState<string>()
  const from = useRef<string>(undefined)
  const [deleting, setDeleting] = useState<Asset[]>()
  const [progress, setProgress] = useState<string>()
  const [problems, setProblems] = useState<string[]>([])
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const picker = useRef<HTMLInputElement>(null)

  const wanted = useDebounced(search, 200)
  const query = new URLSearchParams({ limit: String(limit), order: filters.order })
  for (const [name, value] of Object.entries({ search: wanted, kind: filters.kind || kind || '', show: filters.show, shape: filters.shape })) if (value) query.set(name, value)
  const { data, error, loading, reload } = useApi<{ items: Asset[]; total: number }>(`/media?${query}`)
  const { data: allTags, reload: reloadTags } = useApi<{ items: { tag: string }[] }>('/media/tags')
  const known = allTags?.items.map((t) => t.tag) ?? []
  const items = data?.items ?? []
  const refresh = () => { reload(); reloadTags() }
  const narrowed = !!wanted || Object.entries(filters).some(([name, value]) => name !== 'order' && value)
  const change = (patch: Partial<Filters>) => { setFilters((f) => ({ ...f, ...patch })); setLimit(PAGE); setSelected([]) }

  // What is no longer in the list cannot stay selected without anyone seeing it.
  const chosen = items.filter((a) => selected.includes(a.id))
  const open = items.find((a) => a.id === opened)
  const show = (asset: Asset) => (onPick ? onPick(asset) : setOpened(asset.id))
  // What was just typed, so a file that is opened again before it is saved does not show its old texts.
  const [edits, setEdits] = useState<Record<string, AssetDetails>>({})
  const edit = (id: string, changes: AssetDetails | null) => setEdits(({ [id]: before, ...others }) => changes ? { ...others, [id]: { ...before, ...changes } } : others)
  const step = (by: number) => { const to = open && items[items.indexOf(open) + by]; return to && (() => setOpened(to.id)) }
  const check = (asset: Asset, range: boolean) => {
    const start = range ? items.findIndex((i) => i.id === from.current) : -1
    from.current = asset.id
    if (start >= 0) {
      const [a, b] = [start, items.indexOf(asset)].sort((x, y) => x - y)
      return setSelected([...new Set([...selected, ...items.slice(a, b + 1).map((i) => i.id)])])
    }
    setSelected(selected.includes(asset.id) ? selected.filter((id) => id !== asset.id) : [...chosen.map((c) => c.id), asset.id])
  }

  const send = async (list: Iterable<File>) => {
    const files = [...list]
    const added: Asset[] = []
    const failed: string[] = []
    for (const [i, file] of files.entries()) {
      setProgress(files.length > 1 ? `Uploading ${i + 1} of ${files.length}…` : 'Uploading…')
      if (kind === 'image' && !file.type.startsWith('image/')) { failed.push(`${file.name}: choose an image`); continue }
      try { const asset = await upload(file); rememberAsset(asset); added.push(asset) } catch (e) { failed.push(`${file.name}: ${(e as Error).message}`) }
    }
    setProgress(undefined)
    setProblems(failed)
    if (added.length) {
      setSearch('')
      change(ALL)
      toast(added.length === 1 ? 'The file was uploaded' : `${added.length} files were uploaded`)
    }
    refresh()
  }
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')

  const end = useRef<HTMLDivElement>(null)
  const more = !!data && items.length < data.total && limit < MOST
  useEffect(() => {
    if (!more || loading || !end.current) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setLimit((l) => Math.min(l + PAGE, MOST)) }, { rootMargin: '400px' })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [more, loading])

  const uploadButton = (
    <>
      <input ref={picker} type="file" multiple hidden accept={kind === 'image' ? 'image/*' : undefined} onChange={(e) => { void send([...e.target.files ?? []]); e.target.value = '' }} />
      <Button mode="default" icon={UploadIcon} disabled={!!progress} onClick={() => picker.current?.click()}>{progress ?? 'Upload'}</Button>
    </>
  )
  const views = (
    <span className="flex">
      <IconButton label="Grid" icon={LayoutGridIcon} aria-pressed={view === 'grid'} className={view === 'grid' ? 'bg-pressed' : ''} onClick={() => setView('grid')} />
      <IconButton label="List" icon={ListIcon} aria-pressed={view === 'list'} className={view === 'list' ? 'bg-pressed' : ''} onClick={() => setView('list')} />
    </span>
  )

  return (
    <div
      className={`relative flex min-h-0 min-w-0 flex-1 ${onPick ? 'h-[70dvh]' : ''}`}
      onDragEnter={(e) => { if (hasFiles(e)) { depth.current++; setOver(true) } }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault() }}
      onDragLeave={(e) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false) } }}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); if (!progress) void send([...e.dataTransfer.files]) }}
    >
      <section aria-label="Files" className="@container flex min-h-0 min-w-0 flex-1 flex-col">
        {title && (
          <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5">
            {chosen.length ? <SelectionBar key={selected.join()} chosen={chosen} known={known} onClear={() => setSelected([])} onDelete={() => setDeleting(chosen)} onChanged={() => { setEdits({}); refresh() }} /> : <>
              <h1 className="font-semibold">{title}</h1>
              <span className="flex-1 text-muted-foreground" role="status">{data && `${data.total} ${data.total === 1 ? 'file' : 'files'}`}</span>
              {views}
              {uploadButton}
            </>}
          </header>
        )}
        <div className={`shrink-0 space-y-2.5 ${title ? 'px-5 pb-3 pt-4' : 'pb-3'}`}>
          <div className="flex flex-wrap items-center gap-2">
            <label className="control control-small flex! w-auto! min-w-48 flex-1 items-center gap-2">
              <Icon icon={SearchIcon} className="size-4 text-muted-foreground" />
              <input type="search" aria-label="Search files" placeholder="Name, text or tag" className="min-w-0 flex-1 bg-transparent outline-none" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} />
            </label>
            <div className="no-scrollbar contents @max-lg:flex @max-lg:w-full @max-lg:gap-2 @max-lg:overflow-x-auto">
            {(['kind', 'show', 'shape', 'order'] as const).filter((name) => name !== 'kind' || !kind).map((name) => (
              <Select key={name} small aria-label={LABELS[name]} className={`w-auto! shrink-0 ${name !== 'order' && filters[name] ? 'border-field-line-hover! bg-pressed!' : ''}`} value={filters[name] as string} options={CHOICES[name].map(([value, label]) => ({ value: value as string, label }))} onChange={(value) => change({ [name]: value })} />
            ))}
            </div>
            {!title && views}
            {!title && uploadButton}
          </div>
          {!!problems.length && <Notice><span className="min-w-0 flex-1">{problems.slice(0, 5).map((p) => <span key={p} className="block">{p}</span>)}{problems.length > 5 && `And ${problems.length - 5} more`}</span><IconButton label="Dismiss" icon={XIcon} onClick={() => setProblems([])} /></Notice>}
          {error && <Notice>{error.message}</Notice>}
        </div>
        <div className={`min-h-0 flex-1 overflow-y-auto ${title ? 'px-5 pb-8' : '-mx-1 px-1 pb-1'}`} onKeyDown={(e) => { if (e.key === 'Escape' && chosen.length) { e.stopPropagation(); setSelected([]) } }}>
          {data && !items.length && (narrowed
            ? <div className="py-16 text-center text-muted-foreground"><p className="mb-3">No files match this.</p><Button onClick={() => { setSearch(''); change(ALL) }}>Show all files</Button></div>
            : <p className="py-16 text-center text-muted-foreground">No files yet. Drop them here, or press Upload.</p>)}
          {view === 'grid' ? (
            <ul aria-label="Files" className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
              {items.map((asset) => <Tile key={asset.id} asset={asset} selected={selected.includes(asset.id)} picking={!!onPick} onOpen={() => show(asset)} onCheck={(range) => check(asset, range)} />)}
            </ul>
          ) : !!items.length && (
            <ul aria-label="Files" className="-mx-2 space-y-px">
              {items.map((asset) => <Row key={asset.id} asset={asset} selected={selected.includes(asset.id)} picking={!!onPick} onOpen={() => show(asset)} onCheck={(range) => check(asset, range)} />)}
            </ul>
          )}
          <div ref={end} />
          {limit >= MOST && data && data.total > MOST && <p className="pt-6 text-center text-muted-foreground">These are the first {MOST}. Search or filter to find the others.</p>}
        </div>
      </section>
      {open && (
        <MediaDetails
          asset={{ ...open, meta: { ...open.meta, ...edits[open.id] } as Asset['meta'] }} onEdit={edit} known={known} onClose={() => setOpened(undefined)} onChanged={refresh} onDelete={() => setDeleting([open])}
          previous={step(-1)} next={step(1)}
        />
      )}
      {over && <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-dashed border-field-line-hover bg-bg/85 text-base font-medium">Drop to upload</div>}
      {deleting && <DeleteFiles assets={deleting} onClose={() => setDeleting(undefined)} onDone={() => { setSelected([]); refresh() }} />}
    </div>
  )
}

const KIND_ICONS: [string, IconType][] = [['video/', FilmIcon], ['audio/', MusicIcon]]
/** The picture itself, or an icon with the kind of file. */
function Face({ asset, small }: { asset: Asset; small?: boolean }): ReactNode {
  if (asset.mimeType.startsWith('image/')) return <img src={asset.url} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-contain" />
  const icon = KIND_ICONS.find(([start]) => asset.mimeType.startsWith(start))?.[1] ?? FileIcon
  return small ? <Icon icon={icon} /> : <span className="grid justify-items-center gap-2 text-xs font-medium uppercase"><Icon icon={icon} className="size-7" />{asset.key.split('.').pop()}</span>
}

type FileProps = { asset: Asset; selected: boolean; picking: boolean; onOpen: () => void; onCheck: (range: boolean) => void }
const Check = ({ asset, selected, onCheck, className = '' }: Pick<FileProps, 'asset' | 'selected' | 'onCheck'> & { className?: string }) => (
  <button type="button" role="checkbox" aria-checked={selected} aria-label={`Select ${nameOf(asset)}`} onClick={(e) => onCheck(e.shiftKey)} className={`grid size-5 shrink-0 place-items-center rounded-md border ${selected ? 'border-transparent bg-solid text-on-solid' : 'border-field-line-hover bg-bg'} ${className}`}>{selected && <Icon icon={CheckIcon} className="size-3.5" />}</button>
)

function Tile({ asset, selected, picking, onOpen, onCheck }: FileProps) {
  const name = nameOf(asset)
  return (
    <li className="group relative [contain-intrinsic-size:auto_210px] [content-visibility:auto]">
      <button type="button" aria-haspopup={picking ? undefined : 'dialog'} onClick={onOpen} className={`block w-full select-none overflow-hidden rounded-lg border text-left ${selected ? 'border-ink' : 'border-line hover:border-field-line-hover'}`}>
        <span className="grid aspect-square place-items-center overflow-hidden bg-hover text-muted-foreground"><Face asset={asset} /></span>
        <span className="block truncate px-2.5 pt-2 font-medium" title={name}>{name}</span>
        <span className="block truncate px-2.5 pb-2 text-xs text-muted-foreground">{asset.meta.width ? `${asset.meta.width} × ${asset.meta.height}` : formatSize(asset.size)}</span>
      </button>
      {!picking && <Check asset={asset} selected={selected} onCheck={onCheck} className={`absolute left-2 top-2 ${selected ? '' : 'pointer-fine:opacity-0 pointer-fine:focus-visible:opacity-100 pointer-fine:group-hover:opacity-100'}`} />}
    </li>
  )
}

function Row({ asset, selected, picking, onOpen, onCheck }: FileProps) {
  const { width, height, tags } = asset.meta
  return (
    <li className={`flex items-center gap-3 rounded-lg px-2 ${selected ? 'bg-pressed' : 'hover:bg-hover'}`}>
      {!picking && <Check asset={asset} selected={selected} onCheck={onCheck} />}
      <button type="button" aria-haspopup={picking ? undefined : 'dialog'} onClick={onOpen} className="flex min-w-0 flex-1 select-none items-center gap-3 py-1.5 text-left">
        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md bg-hover text-muted-foreground"><Face asset={asset} small /></span>
        <span className="min-w-0 flex-1 truncate font-medium">{nameOf(asset)}</span>
        <span className="hidden max-w-56 truncate text-muted-foreground @2xl:block">{tags?.join(', ')}</span>
        <span className="hidden w-24 text-right tabular-nums text-muted-foreground @xl:block">{width ? `${width} × ${height}` : ''}</span>
        <span className="w-16 text-right tabular-nums text-muted-foreground">{formatSize(asset.size)}</span>
        <span className="hidden w-24 text-right tabular-nums text-muted-foreground @lg:block">{new Date(asset.createdAt).toLocaleDateString()}</span>
      </button>
    </li>
  )
}

function SelectionBar({ chosen, known, onClear, onDelete, onChanged }: { chosen: Asset[]; known: string[]; onClear: () => void; onDelete: () => void; onChanged: () => void }) {
  const toast = useToast()
  // The tags that all of them have.
  const shared = (chosen[0].meta.tags ?? []).filter((t) => chosen.every((a) => a.meta.tags?.includes(t)))
  const last = useRef(shared)
  const tag = async (next: string[]) => {
    const add = next.filter((t) => !last.current.includes(t))
    const remove = last.current.filter((t) => !next.includes(t))
    last.current = next
    try { await api('/media/tags', { method: 'POST', body: { ids: chosen.map((a) => a.id), add, remove } }); onChanged() } catch (e) { toast((e as Error).message, 'danger') }
  }
  return (
    <div role="group" aria-label="Selection" className="flex min-w-0 flex-1 items-center gap-2">
      <IconButton label="Clear selection" icon={XIcon} onClick={onClear} className="-ml-2" />
      <span role="status" className="flex-1 truncate font-semibold">{chosen.length} selected</span>
      <TagPicker button value={shared} known={known} onChange={(next) => void tag(next)} />
      <Button icon={Trash2Icon} tone="critical" onClick={onDelete}>Delete</Button>
    </div>
  )
}
