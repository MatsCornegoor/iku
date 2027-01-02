'use client'
import {
  ArrowLeftIcon, ClipboardIcon, CodeIcon, Columns2Icon, EllipsisIcon, ExternalLinkIcon, EyeIcon, Maximize2Icon, MessageCircleIcon, Minimize2Icon, XIcon,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { Json } from '../core/content-store.js'
import { rememberPreviewed } from '../core/editing.js'
import type { Editor } from '../core/presence.js'
import type { Perspective } from '../core/query.js'
import type { Marker } from '../core/schema/index.js'
import type { DocumentActionProps, DocumentInspector } from './config.js'
import { Link, navigate, useStudio, useUser } from './context.js'
import { hasChat, useLocations } from './locations.js'
import { Avatar, Icon, IconButton, Menu, type MenuEntry, StatusDot, type Tone, Tooltip, useToast } from './ui.js'

interface HeaderProps {
  info: DocumentActionProps
  /** Who else has this document open. */
  others: Editor[]
  showPublished: boolean
  onShow: (version: Perspective) => void
  backHref: string
  maximized?: boolean
  onMaximize?: () => void
  /** The menus. */
  children: ReactNode
}

/** The bar above a document. Always one row: a narrow pane shows less of what is in it. */
export function DocumentHeader({ info: { record }, others, showPublished, onShow, backHref, maximized, onMaximize, children }: HeaderProps) {
  const publishedAt = record?.publishedAt ? `Published on ${new Date(record.publishedAt).toLocaleString()}` : 'Not published'
  const editedAt = record ? `Edited ${new Date(record.updatedAt).toLocaleString()}` : 'Not saved yet'
  return (
    <header className="flex h-14 shrink-0 items-center justify-end gap-2 border-b border-line px-3 @max-xl:gap-0.5 @max-lg:px-2">
      <Link href={backHref} aria-label="Back" className="rounded-lg p-1.5 hover:bg-hover sm:hidden"><Icon icon={ArrowLeftIcon} className="size-5" /></Link>
      <div role="group" aria-label="Version" className="flex min-w-0 flex-1 gap-1">
        <VersionChip tone="positive" selected={showPublished} disabled={!record?.published} title={publishedAt} onClick={() => onShow('published')}>
          Published
        </VersionChip>
        <VersionChip tone="caution" selected={!showPublished} onClick={() => onShow('draft')} title={editedAt}>Draft</VersionChip>
      </div>
      {others.length > 0 && <AlsoHere others={others} />}
      {children}
      {onMaximize && (
        <IconButton
          label={maximized ? 'Show other panes' : 'Focus this document'} icon={maximized ? Minimize2Icon : Maximize2Icon}
          onClick={onMaximize} className="max-sm:hidden"
        />
      )}
      <Tooltip text="Close document">
        <Link href={backHref} aria-label="Close document" className="grid size-8 place-items-center rounded-lg text-soft hover:bg-hover max-sm:hidden">
          <Icon icon={XIcon} />
        </Link>
      </Tooltip>
    </header>
  )
}

const CHIP = { positive: ['bg-good-tint text-good', 'published'], caution: ['bg-warn-tint text-warn', 'draft'] } as const
interface ChipProps { tone: keyof typeof CHIP; selected: boolean; disabled?: boolean; title: string; onClick: () => void; children: ReactNode }
function VersionChip({ tone, selected, disabled, title, onClick, children }: ChipProps) {
  const [colors, status] = CHIP[tone]
  const look = selected ? `border-transparent ${colors}` : 'border-line text-soft enabled:hover:bg-hover'
  return (
    <Tooltip text={title}>
      <button
        type="button" aria-pressed={selected} disabled={disabled} onClick={onClick}
        className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium disabled:text-faint ${look}`}
      >
        <StatusDot status={status} className={`size-2 ${disabled ? 'opacity-30' : ''}`} />
        <span className={selected ? '' : '@max-[25rem]:sr-only'}>{children}</span>
      </button>
    </Tooltip>
  )
}

export const nameOf = (other: Editor, userId: string) => (other.userId === userId ? 'You, in another tab,' : other.name)

function AlsoHere({ others }: { others: Editor[] }) {
  const user = useUser()
  return (
    <ul aria-label="Also here" className="flex -space-x-1.5 pl-1.5 @max-xl:mr-1.5 @max-xl:[&>li:nth-child(n+2)]:hidden">
      {others.slice(0, 4).map((o) => (
        <li key={o.client}>
          <Tooltip text={`${nameOf(o, user.id)} ${o.editing ? 'is editing' : 'has this open'}`}>
            <span className="block rounded-full ring-2 ring-bg"><Avatar name={o.name} /></span>
          </Tooltip>
        </li>
      ))}
    </ul>
  )
}

const toneDot = (tone?: Tone) => tone && (tone === 'critical' ? 'bg-danger-solid' : tone === 'caution' ? 'bg-warn-dot' : 'bg-brand')

interface MoreOptionsProps {
  info: DocumentActionProps
  /** What the form shows now: the draft, the published or an older version. */
  shown: Json
  title: string
  markers: Marker[]
  inspectors: DocumentInspector[]
  onInspect: (name: string) => void
  /** Shows the JSON, for developers. */
  onSource: () => void
  flush: () => Promise<boolean>
}

/** Where else a document can be seen, and what can be looked up about it. */
export function MoreOptions({ info: { id, type, draft, record }, shown, title, markers, inspectors, onInspect, onSource, flush }: MoreOptionsProps) {
  const studio = useStudio()
  const toast = useToast()
  const locations = useLocations({ ...shown, _id: id, _type: type }, title)
  const draftUrl = record && studio.productionUrl(draft)
  const liveUrl = record?.published ? studio.productionUrl(record.published) : null
  const openPreview = async () => {
    const tab = window.open('about:blank')
    await flush()
    if (!tab) return
    rememberPreviewed(tab, draftUrl!, id)
    tab.location.href = `/api/cms/preview?path=${encodeURIComponent(draftUrl!)}`
  }
  const copyId = () => void navigator.clipboard.writeText(id).then(() => toast('Document ID copied'), () => toast('The browser blocked copying', 'danger'))

  const [place, placeIcon] = hasChat(studio) ? ['with the assistant', MessageCircleIcon] : ['next to the page', Columns2Icon]
  const pages = (record ? locations : []).map((l) => ({
    label: `Edit ${locations.length === 1 ? '' : `“${l.title}” `}${place}`, icon: placeIcon, onSelect: () => navigate(l.href),
  }))
  const tones = inspectors.map((i) => i.tone?.({ markers }))
  const alert = (['critical', 'caution'] as const).find((tone) => tones.includes(tone)) ?? tones.find(Boolean)
  const groups: MenuEntry[][] = [
    [
      ...pages,
      ...(draftUrl ? [{ label: 'Open preview', icon: EyeIcon, onSelect: openPreview }] : []),
      ...(liveUrl ? [{ label: 'View live page', icon: ExternalLinkIcon, onSelect: () => void window.open(liveUrl) }] : []),
    ],
    inspectors.map((i, n) => ({ label: i.title, icon: i.icon, dot: toneDot(tones[n]), onSelect: () => onInspect(i.name) })),
    studio.dev ? [
      { label: 'Inspect', icon: CodeIcon, onSelect: onSource },
      { label: 'Copy document ID', icon: ClipboardIcon, onSelect: copyId },
    ] : [],
  ]
  const options = groups.filter((g) => g.length).flatMap((g, i): MenuEntry[] => (i ? ['divider', ...g] : g))
  if (!options.length) return null
  return (
    <span className="relative flex">
      <Menu trigger={(p) => <IconButton label="More options" icon={EllipsisIcon} {...p} />} items={options} />
      {alert && <span className={`pointer-events-none absolute right-0.5 top-0.5 size-2 rounded-full border border-bg ${toneDot(alert)}`} />}
    </span>
  )
}
