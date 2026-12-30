'use client'
import { usePathname } from 'next/navigation'
import { type AnchorHTMLAttributes, type ComponentType, createContext, Fragment, type MouseEvent, type ReactNode, use, useCallback, useSyncExternalStore } from 'react'
import type { Perspective } from '../core/query.js'
import type { Studio, Tool } from './config.js'

export const BASE = '/admin'

export interface StudioState extends Studio {
  /** Whether this site is connected to Claude. */
  assistant: boolean
  /** Draft or published content, chosen in the sidebar. */
  perspective: Perspective
  setPerspective: (perspective: Perspective) => void
  /** Where a document is edited, or null when no tool can show it. */
  documentHref: (type: string, id: string) => string | null
}
export const StudioContext = createContext<StudioState | null>(null)
export function useStudio(): StudioState {
  const studio = use(StudioContext)
  if (!studio) throw new Error('This component must be rendered inside the studio')
  return studio
}
export const useUser = () => useStudio().currentUser

/** The studio is one page: moving around only changes the address, without a trip to the server. */
export function navigate(href: string, options: { replace?: boolean } = {}) {
  if (href === location.pathname + location.search) return
  window.history[options.replace ? 'replaceState' : 'pushState'](null, '', href)
}
export function Link({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a
      {...props} href={href}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e)
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return
        e.preventDefault()
        navigate(href)
      }}
    />
  )
}

/** The active tool and the raw path segments after it. */
export function useLocation(): { tool: string | undefined; segments: string[] } {
  const [tool, ...segments] = usePathname().slice(BASE.length + 1).split('/').filter(Boolean)
  return { tool, segments }
}
export const toolHref = (tool: Tool | string, segments: string[] = []) => [BASE, typeof tool === 'string' ? tool : tool.name, ...segments].join('/')

/** Renders wrappers from the outside in; each gets `renderDefault` for the next one. */
export function Chain<P extends object>({ components, props, children }: { components: ComponentType<any>[]; props?: P; children: ReactNode }) {
  const render = (i: number): ReactNode => {
    const Component = components[i]
    return Component ? <Component {...props} renderDefault={() => render(i + 1)} /> : <Fragment>{children}</Fragment>
  }
  return render(0)
}

/** A setting kept in this browser. */
export function useStored<T extends string>(key: string, fallback: T): [T, (value: T) => void] {
  const name = `iku.${key}`
  const value = useSyncExternalStore(
    useCallback((notify) => { window.addEventListener('storage', notify); return () => window.removeEventListener('storage', notify) }, []),
    () => (localStorage.getItem(name) as T | null) ?? fallback,
    () => fallback,
  )
  const set = useCallback((next: T) => {
    localStorage.setItem(name, next)
    // The browser only tells other tabs.
    window.dispatchEvent(new StorageEvent('storage', { key: name }))
  }, [name])
  return [value, set]
}
