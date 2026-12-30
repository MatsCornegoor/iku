'use client'
import { useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { DocumentRecord } from '../core/content-store.js'
import { rememberPreviewed } from '../core/editing.js'
import { api } from './api.js'
import { BASE, navigate, useLocation, useStudio } from './context.js'
import { pagesOf, presentationHref, siteTool } from './locations.js'
import { Mascot } from './mascot.js'

/** The address `/admin/open/<id>`, for links from outside the studio. No tool can have this name. */
export const OPEN = 'open'

/**
 * Goes to the page of a document on the website, with drafts in it, or to its form when it has no
 * page. With `?edit=1` it goes to the page in the studio, next to the chat or the form. Only the studio knows where those are,
 * but it is not on screen meanwhile: this is on the way to somewhere else.
 */
export function OpenPreview() {
  const studio = useStudio()
  const { segments: [segment] } = useLocation()
  const edit = useSearchParams().has('edit')
  const [error, setError] = useState<string>()
  useEffect(() => {
    let active = true
    const open = async () => {
      const id = decodeURIComponent(segment ?? '')
      const { type, draft } = await api<DocumentRecord>(`/documents/${encodeURIComponent(id)}`)
      if (!active) return
      const page = pagesOf(studio, { ...draft, _id: id, _type: type }, '')[0]
      if (page && !edit) {
        if (!page.href.startsWith('/')) return window.location.replace(page.href)
        rememberPreviewed(window, page.href, id)
        return window.location.replace(`/api/cms/preview?path=${encodeURIComponent(page.href)}`)
      }
      const site = siteTool(studio.tools)
      const href = page?.href.startsWith('/') && site ? presentationHref(site, page.href, { id, type }) : studio.documentHref(type, id)
      if (href) navigate(href, { replace: true })
      else setError('This document cannot be opened here')
    }
    open().catch((e) => { if (active) setError((e as Error).message) })
    return () => { active = false }
  }, [segment, edit])
  return (
    <main style={{ position: 'fixed', inset: 0, display: 'grid', placeContent: 'center', justifyItems: 'center', gap: 16, padding: 24, textAlign: 'center', font: '16px/24px system-ui, sans-serif', color: '#8a8983' }}>
      {error ? <><h1 style={{ margin: 0, font: '600 20px/28px system-ui, sans-serif' }}>This link does not work</h1><p style={{ margin: 0 }}>{error}. <a href={BASE} style={{ color: 'inherit', textDecoration: 'underline' }}>Go to the studio</a></p></>
        // Only when it takes a while.
        : <div role="status" aria-label="Opening the preview" style={{ width: 48, height: 48, animation: 'iku-appear .3s .5s both' }}><style>{'@keyframes iku-appear { from { opacity: 0 } }'}</style><Mascot className="size-12" /></div>}
    </main>
  )
}
