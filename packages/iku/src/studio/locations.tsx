'use client'
import type { Json } from '../core/content-store.js'
import type { Studio, Tool } from './config.js'
import { type StudioState, toolHref, useLocation, useStudio } from './context.js'

export interface DocumentLocation { title: string; href: string }

/** Whether the chat is next to the website. Otherwise that is the form of a document. */
export const hasChat = ({ tools, assistant }: Pick<StudioState, 'tools' | 'assistant'>) => assistant && tools.some((t) => t.name === 'assistant')

/** Address of the website, with a document next to it. */
export const presentationHref = (tool: Tool, path: string, document?: { id: string; type: string } | null) =>
  `${toolHref(tool, document ? [`${encodeURIComponent(document.id)},type=${encodeURIComponent(document.type)}`] : [])}?preview=${encodeURIComponent(path)}`

export const siteTool = (tools: Tool[]) => tools.find((t) => t.options?.presentation)

/** The pages of the site where a document can be seen. `document` needs its `_id` and `_type`. */
export function pagesOf({ tools, productionUrl }: Studio, document: Json, title: string): DocumentLocation[] {
  const url = productionUrl(document)
  return siteTool(tools)?.options.locations?.[document._type]?.(document) ?? (url ? [{ title, href: url }] : [])
}

/** The pages where a document can be seen, with the address that opens each beside the chat or the form. Empty when already there. */
export function useLocations(document: Json, title: string): DocumentLocation[] {
  const studio = useStudio()
  const { tool: active } = useLocation()
  const tool = siteTool(studio.tools)
  if (!tool || tool.name === active) return []
  const self = { id: document._id, type: document._type }
  return pagesOf(studio, document, title).map((l) => ({ title: l.title, href: presentationHref(tool, l.href, self.id ? self : null) }))
}
