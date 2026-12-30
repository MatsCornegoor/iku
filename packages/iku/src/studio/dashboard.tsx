'use client'
import { PlusIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { randomKey } from '../core/paths.js'
import type { DocumentSummary } from '../server/summaries.js'
import { Link, navigate, useStudio, useUser } from './context.js'
import { SummaryRow } from './summary-row.js'
import { Button, StatusDot } from './ui.js'
import { useApi } from './use-data.js'

const ROWS = 6

/** The first screen of a studio without a connection to Claude: what to make, what to finish, and what was done last. */
export function Dashboard() {
  const { schema, newDocumentOptions, documentHref } = useStudio()
  const { name } = useUser()
  // Only what has a list to be made in, so nothing that exists once.
  const fresh = schema.documentTypes.flatMap((type) => {
    const options = newDocumentOptions(type.name)
    const template = options.find((t) => t.id === type.name) ?? options[0]
    return template && documentHref(type.name, 'new') ? [{ type, template }] : []
  }).slice(0, 4)
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1000px] px-4 pb-14 pt-4 @lg:px-8 @3xl:pt-10">
        <h1 className="mb-6 text-balance text-2xl font-semibold tracking-tight @lg:text-[32px] @lg:leading-10">Hi {name.split(' ')[0]}</h1>
        {!!fresh.length && (
          <div role="group" aria-label="Create" className="mb-10 flex flex-wrap gap-2">
            {fresh.map(({ type, template }) => (
              <Button key={type.name} icon={PlusIcon} onClick={() => navigate(`${documentHref(type.name, `${randomKey()}${randomKey()}`)},template=${encodeURIComponent(template.id)}`)}>New {type.title.toLowerCase()}</Button>
            ))}
          </div>
        )}
        <div className="grid gap-x-12 gap-y-10 @3xl:grid-cols-2">
          <Documents title="Not published yet" query={{ unpublished: '1' }} empty={<><StatusDot status="published" className="size-1.5" />Everything is published</>} />
          <Documents title="Last edited" query={{}} empty="Nothing here yet" />
        </div>
      </div>
    </div>
  )
}

function Documents({ title, query, empty }: { title: string; query: Record<string, string>; empty: ReactNode }) {
  const { schema, documentHref } = useStudio()
  // A few more than fit, as some have no place in the menu.
  const { data, error } = useApi<{ items: DocumentSummary[] }>(`/documents?${new URLSearchParams({ limit: '30', type: schema.documentTypes.map((t) => t.name).join(), ...query })}`, { live: true })
  const rows = data?.items.flatMap((item) => { const href = documentHref(item.type, item.id); return href ? [{ item, href }] : [] }).slice(0, ROWS)
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-2 font-medium text-muted-foreground">{title}</h2>
      {error ? <p role="alert">{error.message}</p>
        : rows && !rows.length ? <p className="flex items-center gap-2 py-1.5">{empty}</p>
        : <ul className="-mx-2.5">{rows?.map(({ item, href }) => <li key={item.id}><Link href={href} className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-hover"><SummaryRow item={item} showType showLanguage /></Link></li>)}</ul>}
    </section>
  )
}
