'use client'
import { HistoryIcon } from 'lucide-react'
import type { DocumentVersion, VersionKind } from '../core/history.js'
import { relativeTime } from './api.js'
import type { DocumentInspector, InspectorProps } from './config.js'
import { useUser } from './context.js'
import { Loading, Notice } from './ui.js'
import { useApi } from './use-data.js'

const LABELS: Record<VersionKind, string> = { edited: 'Edited', published: 'Published', unpublished: 'Unpublished', discarded: 'Changes discarded', restored: 'Older version restored', imported: 'Imported' }
const DOTS: Partial<Record<VersionKind, string>> = { published: 'bg-good-dot', edited: 'bg-warn-dot' }

function History({ id, record, params, setParams }: InspectorProps) {
  const me = useUser()
  const { data, error } = useApi<{ items: DocumentVersion[] }>(record ? `/documents/${encodeURIComponent(id)}/versions` : null, { live: true })
  return (
    <>
      {error && <Notice>{error.message}</Notice>}
      {record && !data && !error && <Loading />}
      {(!record || data?.items.length === 0) && <p className="text-muted-foreground">Versions appear here once this document is edited.</p>}
      <ol aria-label="Versions" className="-mx-2 space-y-px">
        {data?.items.map((v, i) => {
          // The newest one is what the form already shows.
          const selected = params.version ? params.version === String(v.id) : i === 0
          return (
            <li key={v.id}>
              <button type="button" aria-current={selected || undefined} onClick={() => setParams({ version: i ? String(v.id) : undefined, inspect: undefined })} className={`flex w-full gap-2 rounded-md p-2 text-left ${selected ? 'bg-pressed' : 'hover:bg-hover'}`}>
                <span className={`mt-[6px] size-2 shrink-0 rounded-full ${DOTS[v.kind] ?? 'bg-disabled'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{LABELS[v.kind]}{i === 0 && <span className="font-normal text-muted-foreground"> (current)</span>}</span>
                  <span className="block truncate text-muted-foreground" title={new Date(v.updatedAt).toLocaleString()}>{v.user ? `${v.user.id === me.id ? 'You' : v.user.name}, ` : ''}{relativeTime(v.updatedAt)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </>
  )
}

export const historyInspector: DocumentInspector = { name: 'history', title: 'History', icon: HistoryIcon, component: History }
