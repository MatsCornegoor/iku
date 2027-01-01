'use client'
import type { ReactNode } from 'react'
import type { Editor } from '../core/presence.js'
import type { SchemaField } from '../core/schema/index.js'
import type { DocumentActionProps } from './config.js'
import { nameOf } from './document-header.js'
import { Fields, type FormContextValue, FormProvider } from './form.js'
import { Button, Notice, useToast } from './ui.js'
import type { useDocument } from './use-document.js'

/** An older version, in the form itself: to read but not to edit. */
export interface OldVersion {
  /** False while it loads. */
  loaded: boolean
  error?: Error
  /** Fields that are different in the draft. */
  changed: SchemaField[]
}

interface DocumentFormProps {
  info: DocumentActionProps
  state: ReturnType<typeof useDocument>
  others: Editor[]
  form: FormContextValue
  title: string
  old: OldVersion | null
  onField: (name: string) => void
}

/** What to know about this document right now, its title, and its fields. */
export function DocumentForm({ info: { schemaType, singleton, currentUser }, state, others, form, title, old, onField }: DocumentFormProps) {
  const shown = form.document
  const editors = [...new Set(others.filter((o) => o.editing).map((o) => nameOf(o, currentUser.id)))]
  return (
    <div className="mx-auto max-w-[720px] px-5 pb-20 pt-8 @2xl:px-8">
      {editors.length > 0 && state.saveState !== 'conflict' && (
        <Banner>
          <strong className="font-medium">{new Intl.ListFormat('en').format(editors)} {editors.length === 1 ? 'is' : 'are'} editing this document.</strong>
          {' '}Their changes appear here while you are not typing.
        </Banner>
      )}
      {state.saveState === 'conflict' && <Conflict resolve={state.resolveConflict} />}
      {state.saveState === 'error' && (
        <div className="mb-8">
          <Notice><span className="flex-1">{state.saveError}</span><Button onClick={() => void state.flush()}>Try again</Button></Notice>
        </div>
      )}
      {old?.error && <div className="mb-8"><Notice>{old.error.message}</Notice></div>}
      {old?.loaded && (
        <Banner>
          <strong className="font-medium">This is an older version.</strong>{' '}
          {old.changed.length ? <>Different from the current draft: {old.changed.map((f, i) => (
            <span key={f.name}>{i > 0 && ', '}<button type="button" className="underline" onClick={() => onField(f.name)}>{f.type.title}</button></span>
          ))}.</> : 'It is the same as the current draft.'}
        </Banner>
      )}
      <div className="mb-10">
        {!singleton && <p className="mb-2 text-muted-foreground">{schemaType.title}</p>}
        <h2 className="text-balance text-2xl font-bold leading-8 @2xl:text-[28px] @2xl:leading-9">{singleton ? schemaType.title : title}</h2>
      </div>
      {/* Tells the browser which language to check the spelling in. */}
      <div lang={typeof shown.language === 'string' ? shown.language : undefined}>
        <FormProvider value={form}><Fields type={schemaType} value={shown} path={[]} /></FormProvider>
      </div>
    </div>
  )
}

const Banner = ({ children }: { children: ReactNode }) => <p role="status" className="mb-8 rounded-md bg-tint px-3 py-2 text-on-tint">{children}</p>

function Conflict({ resolve }: { resolve: (keep: 'mine' | 'theirs') => Promise<void> }) {
  const toast = useToast()
  return (
    <div className="mb-8">
      <Notice>
        <span className="min-w-56 flex-1">Someone else changed this document while you were editing. Your latest changes are not saved.</span>
        <Button onClick={() => void resolve('theirs')}>Load their version</Button>
        <Button tone="critical" onClick={() => void resolve('mine').catch((e) => toast(e.message, 'danger'))}>Overwrite with mine</Button>
      </Notice>
    </div>
  )
}
