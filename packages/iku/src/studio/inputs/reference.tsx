'use client'
import { ChevronDownIcon, EllipsisVerticalIcon, PlusIcon, RefreshCwIcon, RotateCcwIcon, XIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { randomKey } from '../../core/paths.js'
import type { InputProps } from '../../core/schema/index.js'
import { isTranslated } from '../../core/translations.js'
import type { DocumentSummary } from '../../server/summaries.js'
import { Link, navigate, useStudio } from '../context.js'
import { filterParams } from '../document-list.js'
import { useForm } from '../form.js'
import { SummaryRow } from '../summary-row.js'
import { Button, Icon, IconButton, Menu, Popover } from '../ui.js'
import { useApi, useDebounced, useSummary } from '../use-data.js'

export function ReferenceInput({ id, type, value, path, readOnly, invalid }: InputProps) {
  const { document, edit, referenceHref } = useForm()
  const studio = useStudio()
  const [replacing, setReplacing] = useState(false)
  // A translated document refers to others in its own language.
  const language = isTranslated(studio.translations, document._type) && type.to.some((t) => isTranslated(studio.translations, t)) ? String(document.language) : undefined
  const target: string | undefined = value?._ref
  const summary = useSummary(target)
  const pick = (ref: string) => {
    edit(path, (current: any) => ({ ...(current?._key && { _key: current._key }), _type: current?._type ?? 'reference', _ref: ref, ...(type.weak && { _weak: true }) }))
    setReplacing(false)
  }
  const clear = () => edit(path, (current: any) => (current?._key ? { _key: current._key, _type: current._type } : undefined))
  const templates = type.to.flatMap((t) => studio.newDocumentOptions(t))
  const create = (template: (typeof templates)[number]) => {
    const ref = `${randomKey()}${randomKey()}`
    pick(ref)
    navigate(referenceHref(template.schemaType, ref, template.id, language))
  }

  if (!target || replacing) {
    return (
      <div className="flex gap-1">
        <ReferenceSearch id={id} types={type.to} filter={{ ...filterParams(type.options.filter, type.options.filterParams), ...(language && { language }) }} readOnly={readOnly} invalid={invalid} autoFocus={replacing} onPick={(d) => pick(d.id)} />
        {replacing && <IconButton large label="Cancel replace" icon={XIcon} onClick={() => setReplacing(false)} />}
        {!readOnly && !replacing && templates.length === 1 && <Button large icon={PlusIcon} onClick={() => create(templates[0])}>Create</Button>}
        {!readOnly && !replacing && templates.length > 1 && <Menu trigger={(p) => <Button large icon={PlusIcon} {...p}>Create</Button>} items={templates.map((t) => ({ label: t.title, icon: t.icon, onSelect: () => create(t) }))} />}
      </div>
    )
  }
  // In an array the row around it already has a border and a menu.
  const inArray = typeof path.at(-1) !== 'string'
  return (
    <div className={`flex items-center gap-1 rounded-md ${inArray ? '' : 'border p-1'} ${invalid ? 'border-danger-line bg-danger-tint' : 'border-field-line'}`}>
      {summary
        ? <Link href={referenceHref(summary.type, summary.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 hover:bg-hover"><SummaryRow item={summary} /></Link>
        : <span className={`flex-1 p-2 ${summary === null ? 'text-danger' : 'text-muted-foreground'}`}>{summary === null ? 'This document does not exist' : 'Loading…'}</span>}
      {!readOnly && !inArray && (
        <Menu
          trigger={(p) => <IconButton label="Reference options" icon={EllipsisVerticalIcon} {...p} />}
          items={[
            { label: 'Clear', icon: RotateCcwIcon, danger: true, onSelect: clear },
            { label: 'Replace', icon: RefreshCwIcon, onSelect: () => setReplacing(true) },
          ]}
        />
      )}
    </div>
  )
}

/** A search box with the matching documents below it. */
function ReferenceSearch({ id, types, filter, readOnly, invalid, autoFocus, onPick }: { id: string; types: string[]; filter: Record<string, string>; readOnly: boolean; invalid: boolean; autoFocus: boolean; onPick: (d: DocumentSummary) => void }) {
  const anchor = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const query = new URLSearchParams({ type: types.join(','), limit: '30', search: useDebounced(search, 200), ...filter })
  const { data, error } = useApi<{ items: DocumentSummary[] }>(open ? `/documents?${query}` : null)
  const items = data?.items ?? []
  return (
    <div ref={anchor} className="relative min-w-0 flex-1">
      <input
        id={id} type="text" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-activedescendant={open && items[at] ? `${id}-${at}` : undefined} autoComplete="off" autoFocus={autoFocus}
        placeholder="Type to search" className="control pr-9!" readOnly={readOnly} aria-invalid={invalid} value={search}
        onChange={(e) => { setSearch(e.target.value); setAt(0); setOpen(true) }}
        onClick={() => !readOnly && setOpen(true)} onBlur={(e) => { if (!anchor.current?.contains(e.relatedTarget)) setOpen(false) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setAt(Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))) }
          if (e.key === 'Enter' && open && items[at]) { e.preventDefault(); onPick(items[at]) }
          if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) }
        }}
      />
      <Icon icon={ChevronDownIcon} className="pointer-events-none absolute right-3 top-[11px] size-4 text-muted-foreground" />
      {open && (
        <Popover anchor={anchor} side="bottom-start" matchWidth onClose={() => setOpen(false)}>
          <ul id={`${id}-list`} role="listbox" aria-label="Documents" className="p-1" onMouseDown={(e) => e.preventDefault()}>
            {items.map((item, i) => (
              <li key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onClick={() => onPick(item)} onMouseEnter={() => setAt(i)} className={`flex cursor-pointer items-center gap-2 rounded-md p-2 ${i === at ? 'bg-hover' : ''}`}><SummaryRow item={item} showType={types.length > 1} /></li>
            ))}
            {error && <li className="p-3 text-danger">{error.message}</li>}
            {data && !items.length && <li className="p-3 text-center text-muted-foreground">{search ? `No results for “${search}”` : 'No documents yet'}</li>}
          </ul>
        </Popover>
      )}
    </div>
  )
}
