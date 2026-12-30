'use client'
import { ArrowUpDownIcon, EllipsisIcon, LayoutListIcon, ListIcon, PlusIcon, SearchIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { randomKey } from '../core/paths.js'
import { isTranslated } from '../core/translations.js'
import type { Filter } from '../core/schema/index.js'
import type { DocumentSummary } from '../server/summaries.js'
import { Link, navigate, useStored, useStudio } from './context.js'
import type { Template } from './config.js'
import type { DocumentListNode, Ordering } from './structure.js'
import { PaneHeader, type PaneRouter, rowClass } from './structure-tool.js'
import { SummaryRow } from './summary-row.js'
import { useListLanguage } from './translations.js'
import { Button, Icon, IconButton, Menu, Notice, Select } from './ui.js'
import { useApi, useDebounced } from './use-data.js'

const PAGE = 40
/** The address parameters for a filter, as JSON or in GROQ. */
export const filterParams = (filter: Filter | string | undefined, params?: Record<string, unknown>): Record<string, string> =>
  !filter ? {} : typeof filter === 'string' ? { groq: filter, ...(params && { params: JSON.stringify(params) }) } : { filter: JSON.stringify(filter) }
const orderParam = (by: Ordering) => by.map((b) => (b.direction === 'desc' ? `-${b.field}` : b.field)).join()

export function DocumentList({ node, router }: { node: DocumentListNode; router: PaneRouter }) {
  const { schema, perspective, newDocumentOptions, translations, templates: templatesById } = useStudio()
  const types = node.schemaTypes
  const [search, setSearch] = useState('')
  const [order, setOrder] = useStored<string>(`order.${node.id}`, '')
  const [layout, setLayout] = useStored<'default' | 'compact'>(`layout.${node.id}`, 'default')
  const [limit, setLimit] = useState(PAGE)
  const [language, setLanguage] = useListLanguage()
  // A list that already chooses a language itself keeps that choice.
  const own = typeof node.filter === 'string' ? /\blanguage\b/.test(node.filter) : !!node.filter && 'language' in node.filter
  const translated = !own && types.some((t) => isTranslated(translations, t))
  const orderings = types.length === 1 ? schema.getDocument(types[0])?.orderings ?? [] : []
  const by = orderings.find((o) => o.name === order)?.by ?? (order === 'edited' ? undefined : node.ordering)
  const words = useDebounced(search, 200).trim()
  const query = new URLSearchParams({
    type: types.join(), search: words, limit: String(limit), perspective,
    ...filterParams(node.filter, node.params), ...(node.references && { references: node.references }), // The best matches come first while searching.
    ...(by && !words && { order: orderParam(by) }), ...(translated && language && { language }),
  })
  const { data, error, loading, reload } = useApi<{ items: DocumentSummary[]; total: number }>(`/documents?${query}`, { live: true })

  const templates = (node.templates
    ? node.templates.flatMap(({ templateId, parameters }) => templatesById.filter((t) => t.id === templateId).map((template) => ({ template, parameters })))
    : types.flatMap((type) => newDocumentOptions(type).map((template) => ({ template, parameters: undefined })))) as { template: Template; parameters?: Record<string, unknown> }[]
  const segment = (id: string, type: string, extra: Record<string, string> = {}) => ({ id, params: { ...(types.length > 1 && { type }), ...extra } })
  const create = ({ template, parameters }: (typeof templates)[number]) =>
    navigate(router.childHref(segment(`${randomKey()}${randomKey()}`, template.schemaType, { template: template.id, ...(parameters && { parameters: JSON.stringify(parameters) }), ...(translated && language && isTranslated(translations, template.schemaType) && { language }) })))

  const sentinel = useRef<HTMLLIElement>(null)
  const more = !!data && data.items.length < data.total && limit < 200
  useEffect(() => {
    if (!more || loading || !sentinel.current) return
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setLimit((l) => l + PAGE) })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [more, loading])
  const label = `Create new ${templates.length === 1 ? templates[0].template.title.toLowerCase() : 'document'}`

  return (
    <section aria-label={node.title} className="flex min-h-0 flex-1 flex-col">
      <PaneHeader
        title={node.title} router={router}
        actions={<>
          {templates.length === 1 && <IconButton label={label} icon={PlusIcon} onClick={() => create(templates[0])} />}
          {templates.length > 1 && <Menu trigger={(p) => <IconButton label={label} icon={PlusIcon} {...p} />} items={templates.map((t) => ({ label: t.template.title, icon: t.template.icon ?? schema.getDocument(t.template.schemaType)?.icon, onSelect: () => create(t) }))} />}
          <Menu
            trigger={(p) => <IconButton label="List options" icon={EllipsisIcon} {...p} />}
            items={[
              { heading: 'Sort' },
              ...(node.ordering ? [{ label: 'Default', icon: ArrowUpDownIcon, selected: !order, onSelect: () => setOrder('') }] : []),
              ...orderings.map((o) => ({ label: o.title, icon: ArrowUpDownIcon, selected: o.name === order, onSelect: () => setOrder(o.name) })),
              { label: 'Last edited', icon: ArrowUpDownIcon, selected: order === 'edited' || (!order && !node.ordering), onSelect: () => setOrder('edited') },
              { heading: 'Layout' },
              { label: 'Compact view', icon: ListIcon, selected: layout === 'compact', onSelect: () => setLayout('compact') },
              { label: 'Detailed view', icon: LayoutListIcon, selected: layout === 'default', onSelect: () => setLayout('default') },
            ]}
          />
        </>}
      >
        <div className="flex gap-1 px-3 pb-3">
          <div className="relative min-w-0 flex-1">
          <Icon icon={SearchIcon} className="absolute left-2.5 top-[9px] size-4 text-muted-foreground" />
          <input type="search" className="control control-small pl-8!" aria-label={`Search ${node.title.toLowerCase()}`} placeholder="Search list" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE) }} />
          </div>
          {translated && (
            <Select small aria-label="Language" className="w-auto max-w-36" options={[...translations!.languages.map((l) => ({ value: l.id, label: l.title })), { value: '', label: 'All languages' }]} value={language} onChange={(next) => { setLanguage(next); setLimit(PAGE) }} />
          )}
        </div>
      </PaneHeader>
      {error && <div className="p-3"><Notice><span className="flex-1">{error.message}</span><Button onClick={reload}>Try again</Button></Notice></div>}
      <ul className="min-h-0 flex-1 space-y-px overflow-y-auto p-2">
        {data?.items.map((d) => {
          const open = router.child?.id === d.id
          return (
            <li key={d.id}>
              <Link href={router.childHref(segment(d.id, d.type))} aria-current={open ? 'page' : undefined} className={rowClass(open && (router.active ? 'active' : 'open'))}><SummaryRow item={d} showLanguage={translated && !language} small={layout === 'compact'} /></Link>
            </li>
          )
        })}
        {data?.items.length === 0 && <li className="px-4 py-8 text-center text-muted-foreground">{search ? 'No results found' : perspective === 'published' ? 'Nothing is published yet' : 'No documents of this type'}</li>}
        {more && <li ref={sentinel} className="h-8" />}
        {data && data.total > data.items.length && limit >= 200 && <li className="p-3 text-center text-muted-foreground">Showing the first {data.items.length} of {data.total}. Search to find the rest.</li>}
      </ul>
    </section>
  )
}
