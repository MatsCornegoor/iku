'use client'
import { CircleAlertIcon, CircleCheckIcon, FileIcon, XIcon } from 'lucide-react'
import { cn } from 'cn'
import {
  type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ComponentProps, type ComponentType, createContext, type ReactElement, type ReactNode, type Ref, type RefObject, use, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { ImageCrop, ImageHotspot } from '../core/image.js'
import { Avatar as AvatarBase, AvatarFallback } from '../ui/avatar.js'
import { Badge as BadgeBase } from '../ui/badge.js'
import { buttonVariants } from '../ui/button.js'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from '../ui/dropdown-menu.js'
import { Select as SelectRoot, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select.js'
import { Tabs as TabsRoot, TabsList, TabsTrigger } from '../ui/tabs.js'
import { Tooltip as TooltipRoot, TooltipContent, TooltipTrigger } from '../ui/tooltip.js'
import { CroppedImage } from './cropped-image.js'

export type IconType = string | ComponentType<any>
/** An icon component, or an emoji. */
export function Icon({ icon: I, className = 'size-4' }: { icon: IconType; className?: string }) {
  return typeof I === 'string'
    ? <span aria-hidden className={`grid shrink-0 place-items-center text-[15px] leading-none ${className}`}>{I}</span>
    : <I aria-hidden data-icon="" className={`shrink-0 ${className}`} />
}

export type Tone = 'default' | 'primary' | 'positive' | 'caution' | 'critical'
export type Mode = 'default' | 'ghost' | 'bleed'
type Variant = 'default' | 'outline' | 'ghost' | 'destructive'
const VARIANT: Record<Mode, Variant> = { default: 'default', ghost: 'outline', bleed: 'ghost' }
/** What the tones add to the shadcn button. */
const TONE: Record<Mode, Partial<Record<Tone, string>>> = {
  default: { primary: 'bg-brand text-on-brand hover:bg-brand-hover', critical: 'bg-danger-solid text-on-brand hover:bg-danger-solid hover:brightness-90', positive: 'bg-good-dot text-on-brand hover:bg-good-dot hover:brightness-90' },
  ghost: { primary: 'bg-tint text-on-tint hover:bg-tint hover:text-on-tint hover:brightness-95', critical: 'text-danger hover:bg-danger-tint hover:text-danger' },
  bleed: { critical: 'text-danger hover:bg-danger-tint hover:text-danger', primary: 'text-link hover:bg-tint hover:text-link' },
}
const lookOf = (mode: Mode, tone: Tone, className?: string) => cn(
  // `aria-disabled` and tooltips need the pointer, so a disabled button keeps it.
  'disabled:pointer-events-auto disabled:cursor-not-allowed', mode === 'bleed' && 'text-soft aria-pressed:bg-pressed', TONE[mode][tone], className)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  mode?: Mode; tone?: Tone; icon?: IconType; iconRight?: IconType; large?: boolean; ref?: Ref<HTMLButtonElement>
}
export function Button({ mode = 'ghost', tone = 'default', icon, iconRight, large, className, children, ...props }: ButtonProps) {
  return (
    <button data-slot="button" type="button" {...props} className={cn(buttonVariants({ variant: VARIANT[mode], size: large ? 'lg' : 'default' }), lookOf(mode, tone, className))}>
      {icon && <Icon icon={icon} className={`size-4 ${children ? '-ml-0.5' : ''}`} />}{children}{iconRight && <Icon icon={iconRight} className="-mr-0.5 size-4" />}
    </button>
  )
}

/** A square button with only an icon. The label becomes its tooltip. */
export function IconButton({ label, icon, tone = 'default', mode = 'bleed', large, className, ...props }: Omit<ButtonProps, 'children' | 'iconRight'> & { label: string; icon: IconType }) {
  return (
    <Tooltip text={label}>
      <button data-slot="button" type="button" aria-label={label} {...props} className={cn(buttonVariants({ variant: VARIANT[mode], size: large ? 'icon-lg' : 'icon' }), 'relative', lookOf(mode, tone, className))}><Icon icon={icon} /></button>
    </Tooltip>
  )
}

export const TextLink = ({ className = '', ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} className={`text-link underline-offset-2 hover:underline ${className}`} />

type Side = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end'
/** Keeps a floating element next to its anchor and inside the window. */
function usePlacement(floating: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null>, side: Side, open: boolean, matchWidth?: boolean) {
  useLayoutEffect(() => {
    const el = floating.current
    if (!open || !el) return
    el.showPopover()
    const place = () => {
      if (!anchor.current) return
      const a = anchor.current.getBoundingClientRect()
      if (matchWidth) el.style.width = `${a.width}px`
      const { offsetWidth: w, offsetHeight: h } = el
      const below = a.bottom + 4
      const above = a.top - h - 4
      const top = side.startsWith('top') ? (above > 8 ? above : below) : below + h > innerHeight - 8 && above > 8 ? above : below
      const left = side.endsWith('end') ? a.right - w : a.left
      el.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`
      el.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { observer.disconnect(); window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [floating, anchor, side, open, matchWidth])
}

/** A floating panel in the browser's top layer, so no container can clip it. */
export function Popover({ anchor, side = 'bottom-end', onClose, matchWidth, className = '', children, ...props }: {
  anchor: RefObject<HTMLElement | null>; side?: Side; onClose: () => void; matchWidth?: boolean; className?: string; children: ReactNode; role?: string; id?: string; 'aria-label'?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  usePlacement(ref, anchor, side, true, matchWidth)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (![ref, anchor].some((r) => r.current?.contains(e.target as Node))) close.current() }
    // Clicking into the preview frame gives no pointer event here, only a loss of focus.
    const blur = () => { if (document.activeElement?.tagName === 'IFRAME') close.current() }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('blur', blur)
    return () => { document.removeEventListener('pointerdown', outside); window.removeEventListener('blur', blur) }
  }, [anchor])
  return (
    <div
      ref={ref} popover="manual" {...props}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); anchor.current?.focus() } }}
      className={`fixed max-h-[70dvh] overflow-y-auto rounded-lg bg-popover text-left text-sm font-normal leading-5 text-popover-foreground shadow-pop ${className}`}
    >{children}</div>
  )
}

export function Tooltip({ text, side = 'bottom', children }: { text?: ReactNode; side?: 'bottom' | 'right'; children: ReactNode }) {
  if (!text) return children
  return (
    <TooltipRoot>
      <TooltipTrigger delay={400} render={<span className="inline-flex" />}>{children}</TooltipTrigger>
      <TooltipContent side={side}>{text}</TooltipContent>
    </TooltipRoot>
  )
}

export interface MenuItem { label: string; icon?: IconType; onSelect: () => void; danger?: boolean; disabled?: boolean; selected?: boolean; hint?: string; /** The colour of a dot at the end. */ dot?: string }
export type MenuEntry = MenuItem | { heading: string } | 'divider'
/** Spread these on a button. */
export type TriggerProps = ComponentProps<'button'> & { ref?: Ref<any> }

/** With a header it is a larger menu, with more room around everything. */
export function Menu({ trigger, items, side = 'bottom-end', header }: { trigger: (props: TriggerProps) => ReactElement; items: MenuEntry[]; side?: Side; header?: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null)
  const chosen = useRef(false)
  const [vertical, align] = side.split('-') as ['bottom' | 'top', 'start' | 'end']
  return (
    <DropdownMenu onOpenChange={(open) => { if (open) chosen.current = false }}>
      <DropdownMenuTrigger ref={button} render={(props) => trigger(props as TriggerProps)} />
      <DropdownMenuContent side={vertical} align={align} finalFocus={() => !chosen.current} sideOffset={header ? 8 : 4} className={header ? 'w-(--anchor-width) min-w-[215px] rounded-xl p-1.5' : 'w-auto min-w-44'}>
        {header && <><div className="px-2 py-2.5">{header}</div><DropdownMenuSeparator className="mx-2 my-1.5" /></>}
        {items.map((item, i) => item === 'divider' ? <DropdownMenuSeparator key={i} className={header ? 'mx-2 my-1.5' : undefined} />
          : 'heading' in item ? <p key={item.heading} className="px-1.5 py-1 text-xs font-medium text-muted-foreground">{item.heading}</p>
          : (
            <DropdownMenuItem key={i} variant={item.danger ? 'destructive' : 'default'} disabled={item.disabled} aria-current={item.selected || undefined} onClick={() => {
              // Before the action, which may move the focus on to a dialog or back into a text.
              chosen.current = true
              button.current?.focus({ preventScroll: true })
              item.onSelect()
            }} className={cn(header && 'h-9 gap-3 rounded-lg px-2.5', item.selected && 'bg-pressed')}>
              {item.icon && <Icon icon={item.icon} className={cn('size-4', header ? 'text-muted-foreground' : '-ml-0.5')} />}<span className="flex-1 whitespace-nowrap">{item.label}</span>
              {item.dot && <span aria-hidden className={`ml-2 size-2 rounded-full ${item.dot}`} />}
              {item.hint && <DropdownMenuShortcut className="tracking-normal">{item.hint}</DropdownMenuShortcut>}
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export interface SelectProps<T extends string | number> {
  options: { value: T; label: string }[]
  value?: T
  defaultValue?: T
  onChange?: (value: T) => void
  /** For use in a form. */
  name?: string
  id?: string
  small?: boolean
  disabled?: boolean
  className?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
}
/** A dropdown to choose one value from. */
export function Select<T extends string | number>({ options, value, defaultValue, onChange, name, disabled, small, className, ...trigger }: SelectProps<T>) {
  return (
    <SelectRoot items={options} value={value} defaultValue={defaultValue} name={name} disabled={disabled} onValueChange={(next) => { if (next !== null) onChange?.(next as T) }}>
      <SelectTrigger {...trigger} size={small ? 'sm' : 'default'} className={cn('control flex! w-full', small && 'control-small', className)}><SelectValue /></SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="w-auto min-w-(--anchor-width) p-1">
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </SelectRoot>
  )
}

/** Dialogs opened from a document stay inside its pane, so the rest of the studio remains usable. */
export const DialogContainer = createContext<HTMLElement | null>(null)
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([hidden]), select:not(:disabled), textarea:not(:disabled), [contenteditable=true]'

/** Mount it to open it. A wide one keeps its height, whatever is in it. With `side` it is a panel over the right of the pane, and what is beside it stays usable. */
export function Dialog({ title, onClose, children, footer, wide, side, global }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; side?: boolean; global?: boolean }) {
  const pane = use(DialogContainer)
  const container = global ? null : pane
  const ref = useRef<HTMLDivElement>(null)
  const heading = useId()
  const [root, setRoot] = useState<Element | null>(null)
  useEffect(() => { setRoot(container ?? document.querySelector('.studio')) }, [container])
  useEffect(() => {
    if (!root) return
    const before = document.activeElement as HTMLElement | null
    const body = ref.current?.querySelector('[data-dialog-body]')
    if (!ref.current?.contains(document.activeElement)) (body?.querySelector<HTMLElement>('[data-input] :is(input:not([hidden]), textarea, select, button)') ?? body?.querySelector<HTMLElement>(FOCUSABLE) ?? ref.current)?.focus({ preventScroll: true })
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }) }
  }, [root])
  if (!root) return null
  return createPortal(
    <div
      className={`${container ? 'absolute' : 'fixed'} inset-0 z-40 flex ${side ? 'pointer-events-none justify-end overflow-hidden' : 'items-center justify-center bg-black/25 p-3 backdrop-blur-[2px] animate-in fade-in-0 duration-100 dark:bg-black/60'}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) { e.stopPropagation(); onClose() } }}
    >
      <div
        ref={ref} role="dialog" aria-modal={!container} aria-labelledby={heading} tabIndex={-1}
        onKeyDown={(e) => {
          // React also reports keys from a dropdown opened here, which closes itself.
          if (!ref.current?.contains(e.target as Node)) return
          if (e.key === 'Escape') { e.stopPropagation(); onClose() }
          if (side || e.key !== 'Tab') return
          e.stopPropagation()
          const all = [...ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent)
          const edge = e.shiftKey ? all[0] : all.at(-1)
          if (e.target === edge && all.length) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus() }
        }}
        className={`flex max-h-full w-full flex-col bg-popover text-popover-foreground shadow-pop outline-none animate-in ${side ? 'pointer-events-auto h-full max-w-[360px] border-l border-line slide-in-from-right duration-200 motion-reduce:animate-none' : `rounded-xl zoom-in-95 duration-100 ${wide ? 'h-[min(800px,100%)] max-w-[960px]' : 'max-w-[640px]'}`}`}
      >
        <header className="flex items-center gap-3 border-b border-line py-3 pl-5 pr-3">
          <h2 id={heading} className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</h2>
          <IconButton label="Close dialog" icon={XIcon} onClick={onClose} />
        </header>
        <div data-dialog-body className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <footer className="flex justify-end gap-2 rounded-b-xl border-t border-line bg-muted/50 p-3">{footer}</footer>}
      </div>
    </div>,
    root,
  )
}

const NOTICE = {
  danger: 'border-danger-line bg-danger-tint text-danger', warn: 'border-warn-line bg-warn-tint text-warn', plain: 'border-line bg-hover text-muted-foreground',
}
export function Notice({ tone = 'danger', children }: { tone?: keyof typeof NOTICE; children: ReactNode }) {
  return <div role={tone === 'danger' ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 ${NOTICE[tone]}`}>{children}</div>
}

type Toast = { id: number; message: string; tone: 'ok' | 'danger' }
const ToastContext = createContext<(message: string, tone?: Toast['tone']) => void>(() => {})
export const useToast = () => use(ToastContext)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const remove = (id: number) => setToasts((t) => t.filter((x) => x.id !== id))
  const show = useCallback((message: string, tone: Toast['tone'] = 'ok') => {
    const id = Math.random()
    setToasts((t) => [...t, { id, message, tone }])
    setTimeout(() => remove(id), tone === 'danger' ? 8000 : 4000)
  }, [])
  return (
    <ToastContext value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-10 right-0 z-50 flex w-full max-w-[360px] flex-col gap-2 p-3">
        {toasts.map((t) => (
          <div key={t.id} className={`pointer-events-auto flex items-center gap-2 rounded-xl py-2.5 pl-3 pr-2 font-medium shadow-pop animate-in fade-in-0 slide-in-from-bottom-2 ${t.tone === 'danger' ? 'bg-danger-tint text-danger' : 'bg-good-tint text-good'}`}>
            <Icon icon={t.tone === 'danger' ? CircleAlertIcon : CircleCheckIcon} /><span className="min-w-0 flex-1">{t.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => remove(t.id)}><Icon icon={XIcon} /></button>
          </div>
        ))}
      </div>
    </ToastContext>
  )
}

const BADGE: Record<Tone, string> = {
  default: 'bg-pressed text-muted-foreground', primary: 'bg-tint text-on-tint', positive: 'bg-good-tint text-good', caution: 'bg-warn-tint text-warn', critical: 'bg-danger-tint text-danger',
}
export const Badge = ({ tone = 'default', title, children }: { tone?: Tone; title?: string; children: ReactNode }) =>
  <BadgeBase title={title} className={BADGE[tone]}>{children}</BadgeBase>

/** The same marks everywhere: green for what is online, orange for what is not published yet. */
export const StatusDot = ({ status, className = 'size-2' }: { status: 'draft' | 'published'; className?: string }) => <span aria-hidden className={`shrink-0 rounded-full ${status === 'published' ? 'bg-good-dot' : 'bg-warn-dot'} ${className}`} />

export function StatusDots({ status, hasChanges }: { status: 'draft' | 'published'; hasChanges: boolean }) {
  const label = status === 'draft' ? 'Draft' : hasChanges ? 'Edited' : 'Published'
  return (
    <span title={label} className="flex shrink-0 items-center gap-1 px-1">
      {status === 'published' && <StatusDot status="published" className="size-1.5" />}
      {(status === 'draft' || hasChanges) && <StatusDot status="draft" className="size-1.5" />}
      <span className="sr-only">{label}</span>
    </span>
  )
}

export function Thumb({ url, icon = FileIcon, crop, hotspot, small }: { url?: string; icon?: IconType; crop?: ImageCrop; hotspot?: ImageHotspot; small?: boolean }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center overflow-hidden rounded-md text-muted-foreground ${small ? 'size-5' : `size-9 ${url ? '' : 'shadow-[inset_0_0_0_1px_var(--line)]'}`}`}>
      {url ? <CroppedImage url={url} crop={crop} hotspot={hotspot} loading="lazy" /> : <Icon icon={icon} />}
    </span>
  )
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  return <AvatarBase aria-hidden size={large ? 'default' : 'sm'} className={large ? 'size-9' : undefined}><AvatarFallback className={cn('bg-solid font-semibold text-on-solid', large ? 'text-[13px]!' : 'text-[10px]!')}>{initials}</AvatarFallback></AvatarBase>
}

export const Loading = ({ label = 'Loading…' }: { label?: string }) => <p role="status" className="p-5 text-center text-muted-foreground">{label}</p>

export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: { id: T; title: string; icon?: IconType; badge?: ReactNode }[]; value: T; onChange: (id: T) => void }) {
  return (
    <TabsRoot value={value} onValueChange={(id) => onChange(id as T)}>
      <TabsList aria-label={label} className="h-auto! max-w-full flex-wrap justify-start">
        {tabs.map((tab) => <TabsTrigger key={tab.id} value={tab.id} className="h-7 flex-none px-2.5">{tab.icon && <Icon icon={tab.icon} className="-ml-0.5 size-4" />}{tab.title}{tab.badge}</TabsTrigger>)}
      </TabsList>
    </TabsRoot>
  )
}
