'use client'
import { type AnchorHTMLAttributes, createContext, use } from 'react'
import { Link, useStudio } from './context.js'

/** Opens the page of a document beside the chat. Without it, links go to the form in the lists. */
export const OpenDocument = createContext<((document: { id: string; type: string }) => void) | null>(null)

/** A link to a document from the chat. Only text when nothing can show it. */
export function DocumentLink({ type, id, children, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'type'> & { type: string; id: string }) {
  const open = use(OpenDocument)
  const href = useStudio().documentHref(type, id)
  if (!href) return children
  return (
    <Link
      {...props} href={href}
      onClick={(e) => { if (open && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.button) { e.preventDefault(); open({ id, type }) } }}
    >{children}</Link>
  )
}
