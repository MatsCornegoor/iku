'use client'
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, FileIcon, LinkIcon, PlusIcon, TagIcon, Trash2Icon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import type { Asset, AssetDetails } from '../core/media-store.js'
import type { DocumentSummary } from '../server/summaries.js'
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, ComboboxTrigger, useComboboxAnchor } from '../ui/combobox.js'
import { api, formatSize } from './api.js'
import { Link, useStudio } from './context.js'
import { SummaryRow } from './summary-row.js'
import { Button, Dialog, Icon, IconButton, Notice, useToast } from './ui.js'
import { rememberAsset, useApi } from './use-data.js'

export const nameOf = (asset: Asset) => asset.meta.title ?? asset.meta.filename ?? asset.key.split('/').pop()!

const countOf = (n: number) => `${n} ${n === 1 ? 'document' : 'documents'}`
const useUsage = (id: string | undefined) => useApi<{ items: DocumentSummary[] }>(id ? `/media/${encodeURIComponent(id)}/documents` : null)

/** The documents with a file in them, in their draft or on the website. */
function UsedIn({ documents }: { documents: DocumentSummary[] }) {
  const { documentHref } = useStudio()
  return (
    <ul className={documents.length > 3 ? 'scroll-area max-h-48 overflow-y-auto overscroll-contain rounded-lg border border-line p-1' : '-mx-2'}>
      {documents.map((item) => {
        const href = documentHref(item.type, item.id)
        const row = <SummaryRow item={item} showType showLanguage />
        return <li key={item.id}>{href ? <Link href={href} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover">{row}</Link> : <span className="flex items-center gap-2.5 px-2 py-1.5">{row}</span>}</li>
      })}
    </ul>
  )
}

interface DetailsProps { asset: Asset; onEdit: (id: string, changes: AssetDetails | null) => void; known: string[]; onChanged: () => void }

/** One file: what it looks like, what it says, and where it is used. Texts are saved when you leave the field. */
export function MediaDetails({ onClose, onDelete, previous, next, ...props }: DetailsProps & { onClose: () => void; onDelete: () => void; previous?: () => void; next?: () => void }) {
  const toast = useToast()
  const { id, url } = props.asset
  const { data: usage } = useUsage(id)
  // Leaving a field saves it, also when the window closes.
  const close = () => { (document.activeElement as HTMLElement | null)?.blur(); onClose() }
  const copy = () => navigator.clipboard.writeText(new URL(url, location.origin).href).then(() => toast('The link was copied'), () => toast('The link could not be copied', 'danger'))
  return (
    <Dialog
      wide title={nameOf(props.asset)} onClose={close}
      footer={<>
        <Button mode="bleed" tone="critical" icon={Trash2Icon} onClick={onDelete}>Delete<span className="max-sm:sr-only"> file</span></Button>
        <span className="flex-1" />
        <IconButton label="Copy link" icon={LinkIcon} onClick={() => void copy()} />
        <IconButton label="Open original" icon={ExternalLinkIcon} onClick={() => void window.open(url, '_blank', 'noreferrer')} />
        <span className="mx-1 w-px bg-line" />
        <IconButton label="Previous file" icon={ChevronLeftIcon} disabled={!previous} onClick={previous} />
        <IconButton label="Next file" icon={ChevronRightIcon} disabled={!next} onClick={next} />
      </>}
    ><Details key={id} {...props} used={usage?.items} /></Dialog>
  )
}

function Details({ asset, known, onChanged, onEdit, used }: DetailsProps & { used?: DocumentSummary[] }) {
  const toast = useToast()
  const { meta, mimeType, url } = asset
  const save = async (changes: AssetDetails) => {
    onEdit(asset.id, changes)
    try { rememberAsset(await api<Asset>(`/media/${encodeURIComponent(asset.id)}`, { method: 'PATCH', body: changes })); onChanged() } catch (e) { onEdit(asset.id, null); toast((e as Error).message, 'danger') }
  }
  const text = (name: 'title' | 'alt' | 'description' | 'credit', label: string, more?: { hint?: string; long?: boolean; placeholder?: string }) =>
    <TextField label={label} value={meta[name] ?? ''} onSave={(value) => void save({ [name]: value })} {...more} />
  const image = mimeType.startsWith('image/')
  return (
    <div className="grid gap-x-7 gap-y-6 md:grid-cols-2">
      <div className="min-w-0 space-y-5">
        <div className="grid h-61 place-items-center overflow-hidden rounded-lg bg-hover text-muted-foreground">
          {image ? <img src={url} alt={meta.alt ?? ''} className="max-h-61 max-w-full rounded-lg object-contain" />
            : mimeType.startsWith('video/') ? <video src={url} controls preload="metadata" className="max-h-61 w-full" />
            : mimeType.startsWith('audio/') ? <audio src={url} controls preload="metadata" className="w-full px-4" />
            : <span className="grid justify-items-center gap-2 text-xs font-medium uppercase"><Icon icon={FileIcon} className="size-8" />{asset.key.split('.').pop()}</span>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-muted-foreground [&>dd]:min-w-0 [&>dd]:break-words [&>dd]:text-soft">
          <dt>File</dt><dd>{meta.filename ?? asset.key.split('/').pop()}</dd>
          <dt>Type</dt><dd>{mimeType}</dd>
          {meta.width && <><dt>Dimensions</dt><dd>{meta.width} × {meta.height}</dd></>}
          <dt>Size</dt><dd>{formatSize(asset.size)}</dd>
          <dt>Added</dt><dd>{new Date(asset.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</dd>
        </dl>
        <section aria-label="Used in" className="border-t border-line pt-4">
          <h3 className="mb-1.5 font-medium">Used in{!!used?.length && <span className="font-normal text-muted-foreground"> {countOf(used.length)}</span>}</h3>
          {used && (used.length ? <UsedIn documents={used} /> : <p className="text-muted-foreground">No document uses this file.</p>)}
        </section>
      </div>
      <div className="min-w-0 space-y-5">
        {image && text('alt', 'Alternative text', { hint: 'What is in the picture, for people who cannot see it.', long: true })}
        {text('title', 'Title', { placeholder: meta.filename })}
        <Labelled label="Tags">{(id) => <TagPicker id={id} value={meta.tags ?? []} known={known} onChange={(tags) => void save({ tags })} />}</Labelled>
        {text('description', 'Description', { long: true })}
        {text('credit', 'Credit', { placeholder: 'For example the photographer' })}
      </div>
    </div>
  )
}

function Labelled({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId()
  return <div><label htmlFor={id} className="mb-1.5 block font-medium">{label}</label>{children(id)}{hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}</div>
}

function TextField({ label, value, onSave, hint, long, placeholder }: { label: string; value: string; onSave: (value: string) => void; hint?: string; long?: boolean; placeholder?: string }) {
  const [text, setText] = useState(value)
  const Tag = long ? 'textarea' : 'input'
  return (
    <Labelled label={label} hint={hint}>
      {(id) => (
        <Tag
          id={id} className="control" {...(long && { rows: 2 })} maxLength={2000} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (text.trim() !== value) onSave(text.trim()) }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur() } }}
        />
      )}
    </Labelled>
  )
}

/** Adds and removes tags. With `button` it is a button for several files, and else a field with the tags below it. */
export function TagPicker({ id, value: initial, known, onChange, button }: { id?: string; value: string[]; known: string[]; onChange: (tags: string[]) => void; button?: boolean }) {
  // Kept here too, as saving takes a moment and someone may tick the next one already.
  const [value, setValue] = useState(initial)
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const anchor = useComboboxAnchor()
  const change = (tags: string[]) => { setValue(tags); setText(''); onChange(tags) }
  const typed = text.trim()
  const all = [...new Set([...known, ...value])].sort((a, b) => a.localeCompare(b))
  // Not a second “team” next to “Team”.
  const fresh = !!typed && !all.some((t) => t.toLowerCase() === typed.toLowerCase())
  const options = (
    <>
      <ComboboxEmpty>{typed ? 'No tags found' : 'Type to make the first tag'}</ComboboxEmpty>
      <ComboboxList>{(tag: string) => <ComboboxItem key={tag} value={tag}>{fresh && tag === typed ? <><Icon icon={PlusIcon} />Create “{tag}”</> : tag}</ComboboxItem>}</ComboboxList>
    </>
  )
  return (
    // Escape closes the list first, and not the window around it.
    <div className="contents" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) } }}>
      <Combobox
        multiple autoHighlight items={fresh ? [...all, typed] : all} value={value} open={open} inputValue={text} onInputValueChange={setText}
        // It stays open to pick several.
        onOpenChange={(next, { reason }) => { if (next || reason !== 'item-press') setOpen(next) }}
        // Escape in a closed list would remove all tags.
        onValueChange={(tags: string[], { reason }) => { if (reason !== 'escape-key') change(tags) }}
      >
        {button ? <>
          <ComboboxTrigger render={<Button icon={TagIcon} />}>Tags</ComboboxTrigger>
          <ComboboxContent align="end" className="w-64" aria-label="Tags of the selection"><ComboboxInput showTrigger={false} maxLength={60} aria-label="Find or create a tag" placeholder="Find or create a tag" />{options}</ComboboxContent>
        </> : <>
          <div ref={anchor}><ComboboxInput id={id} maxLength={60} placeholder="Find or create a tag" className="h-[38px] border-field-line bg-[light-dark(var(--bg),rgb(255_255_255/0.03))] hover:border-field-line-hover" /></div>
          <ComboboxContent anchor={anchor}>{options}</ComboboxContent>
        </>}
      </Combobox>
      {!button && !!value.length && (
        <ul aria-label="Tags of this file" className="mt-2 flex flex-wrap gap-1.5">
          {value.map((tag) => <li key={tag} className="flex h-7 items-center rounded-full bg-pressed pl-3 pr-1 text-soft">{tag}<button type="button" aria-label={`Remove ${tag}`} onClick={() => change(value.filter((t) => t !== tag))} className="ml-1 grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-hover hover:text-ink"><Icon icon={XIcon} className="size-3.5" /></button></li>)}
        </ul>
      )}
    </div>
  )
}

export function DeleteFiles({ assets, onClose, onDone }: { assets: Asset[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const one = assets.length === 1
  const { data: usage, error } = useUsage(one ? assets[0].id : undefined)
  const used = usage?.items ?? []
  const remove = async () => {
    setBusy(true)
    try {
      const { removed, used: kept } = await api<{ removed: string[]; used: string[] }>('/media/delete', { method: 'POST', body: { ids: assets.map((a) => a.id) } })
      const gone = removed.length === 1 ? 'The file was deleted' : `${removed.length} files were deleted`
      if (kept.length) toast(one ? 'This file is still used in a document' : `${removed.length ? `${gone}. ` : ''}${kept.length} still used in a document, so ${kept.length === 1 ? 'it stays' : 'they stay'}`, removed.length ? 'ok' : 'danger')
      else toast(gone)
      onDone()
    } catch (e) { toast((e as Error).message, 'danger') }
    onClose()
  }
  if (used.length) {
    return (
      <Dialog title="This file cannot be deleted yet" onClose={onClose} footer={<Button mode="default" onClick={onClose}>Close</Button>}>
        <Notice tone="warn"><Icon icon={TriangleAlertIcon} /><span className="min-w-0 flex-1">{nameOf(assets[0])} is used in {countOf(used.length)}. Take it out there first, and publish that.</span></Notice>
        <div className="px-2 pt-4"><UsedIn documents={used} /></div>
      </Dialog>
    )
  }
  return (
    <Dialog title={one ? 'Delete this file?' : `Delete ${assets.length} files?`} onClose={onClose} footer={<><Button mode="bleed" onClick={onClose}>Cancel</Button><Button mode="default" tone="critical" disabled={busy || (one && !usage && !error)} onClick={() => void remove()}>Delete</Button></>}>
      <p>{one ? `${nameOf(assets[0])} is removed from storage.` : 'They are removed from storage. Files that a document still uses stay.'} This cannot be undone.</p>
    </Dialog>
  )
}
