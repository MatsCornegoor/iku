'use client'
import { CircleAlertIcon, CircleCheckIcon, LinkIcon, TriangleAlertIcon } from 'lucide-react'
import type { Backlink } from '../core/content-store.js'
import { isObject, type Path } from '../core/paths.js'
import { type SchemaType, memberOf } from '../core/schema/index.js'
import type { DocumentInspector, InspectorProps } from './config.js'
import { Link, useStudio } from './context.js'
import { Icon, Notice } from './ui.js'
import { useApi } from './use-data.js'

/** Field titles along a path, such as "Sections / Hero / Heading". */
function pathTitle(type: SchemaType, path: Path, document: any): string {
  const titles: string[] = []
  let current: SchemaType | undefined = type
  let value = document
  for (const step of path) {
    if (typeof step === 'string') { current = current?.fields.find((f) => f.name === step)?.type; value = value?.[step] }
    else {
      value = isObject(step) ? value?.find?.((v: any) => v?._key === step._key) : value?.[step as number]
      current = (current && memberOf(current, value)) ?? current?.of[0]
    }
    if (current) titles.push(current.title)
  }
  return titles.join(' / ')
}

function Validation({ markers, schemaType, draft, focus }: InspectorProps) {
  return (
    <ul className="space-y-1.5">
      {!markers.length && <li className="flex items-center gap-2 text-muted-foreground"><Icon icon={CircleCheckIcon} />No validation errors</li>}
      {[...markers].sort((a, b) => a.level.localeCompare(b.level)).map((m, i) => (
        <li key={i}>
          <button type="button" onClick={() => focus(m.path)} className={`flex w-full gap-2 rounded-md px-3 py-2 text-left ${m.level === 'error' ? 'bg-danger-tint text-danger' : m.level === 'info' ? 'bg-tint text-on-tint' : 'bg-warn-tint text-warn'}`}>
            <Icon icon={m.level === 'error' ? CircleAlertIcon : TriangleAlertIcon} />
            <span className="min-w-0"><span className="block font-medium">{pathTitle(schemaType, m.path, draft) || schemaType.title}</span>{m.message}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function UsedBy({ id }: InspectorProps) {
  const { schema, documentHref } = useStudio()
  const { data, error } = useApi<{ items: Backlink[] }>(`/documents/${id}/references`, { live: true })
  return (
    <>
      {error && <Notice>{error.message}</Notice>}
      {data?.items.length === 0 && <p className="text-muted-foreground">No other document refers to this one.</p>}
      <ul className="-mx-2 space-y-px">
        {data?.items.map((link) => {
          const type = schema.getDocument(link.type)
          return (
            <li key={link.sourceId}>
              <Link href={documentHref(link.type, link.sourceId) ?? '#'} className="block rounded-md p-2 hover:bg-hover">
                <span className="block truncate font-medium">{link.title}</span>
                <span className="block truncate text-muted-foreground">{type?.title ?? link.type}, in {link.paths.length === 1 ? link.paths[0].replace(/\[_key=="[^"]*"\]/g, '') : `${link.paths.length} places`}{!link.inPublished && ' (draft only)'}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </>
  )
}

export const validationInspector: DocumentInspector = {
  name: 'validation', title: 'Validation', icon: CircleCheckIcon, component: Validation,
  tone: ({ markers }) => (markers.some((m) => m.level === 'error') ? 'critical' : markers.length ? 'caution' : undefined),
}
export const usedByInspector: DocumentInspector = { name: 'used-by', title: 'Used by', icon: LinkIcon, component: UsedBy }
