'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentRecord, Json } from '../core/content-store.js'
import type { Path } from '../core/paths.js'
import type { Editor } from '../core/presence.js'
import { previewOf } from '../core/preview.js'
import { evaluate } from '../core/schema/index.js'
import { isTranslated } from '../core/translations.js'
import { type DocumentActionProps, type Studio, templateValue } from './config.js'
import { Link, navigate, useStudio } from './context.js'
import { RestoreBar, StatusBar } from './document-footer.js'
import { DocumentForm } from './document-form.js'
import { DocumentHeader, MoreOptions } from './document-header.js'
import type { FormContextValue } from './form.js'
import type { View } from './structure.js'
import { languageFor, LanguageMenu, useTranslations, type Version } from './translations.js'
import { Dialog, DialogContainer, Loading, Notice, Tabs, useToast } from './ui.js'
import { useApi } from './use-data.js'
import { useDocument } from './use-document.js'
import { useOperations } from './use-operations.js'
import { usePresence } from './use-presence.js'

export interface DocumentPaneProps {
  id: string
  type: string
  /** A document that exists once: it can always be opened, and not duplicated. */
  singleton: boolean
  views: View[]
  params: Record<string, string>
  setParams: (patch: Record<string, string | undefined>) => void
  backHref: string
  /** Where a referenced document opens. */
  referenceHref: (type: string, id: string, template?: string, language?: string) => string
  /** Where another language version of this document opens. */
  translationHref: (document: Json) => string
  maximized?: boolean
  onMaximize?: () => void
  /** Scrolls to a field whenever `nonce` changes. */
  focus?: { path: Path; nonce: number }
}

/** Loads one document. Everything it shows can be extended in `createStudio`: views, actions, badges, inspectors and inputs. */
export function DocumentPane(props: DocumentPaneProps) {
  const { id, type } = props
  const state = useDocument({ id, type, initial: initialValue(useStudio(), props) })
  const versions = useTranslations(id, type)
  const toast = useToast()
  // Asked here, next to the document itself, so that both arrive in one call.
  const others = usePresence({
    id, dirty: state.saveState === 'dirty' || state.saveState === 'saving', currentRev: state.currentRev,
    catchUp: state.catchUp, onCatchUp: () => toast('Updated with changes made by someone else'),
  })
  if (state.loadError) {
    return (
      <div className="p-5">
        <Notice><span className="flex-1">{state.loadError}</span><Link href={props.backHref} className="underline">Go back</Link></Notice>
      </div>
    )
  }
  return state.doc ? <LoadedPane {...props} versions={versions} others={others} state={state} doc={state.doc} /> : <Loading />
}

/** What a document starts with when it does not exist yet. Undefined when it has to exist. */
function initialValue(studio: Studio, { type, singleton, params }: DocumentPaneProps): (() => Json) | undefined {
  const { templates, translations } = studio
  const template = templates.find((t) => t.id === params.template && t.schemaType === type)
    ?? (singleton || params.template ? templates.find((t) => t.id === type) : undefined)
  return template && (() => {
    let parameters
    try { parameters = JSON.parse(params.parameters ?? '{}') } catch { /* A broken address still opens. */ }
    const value = templateValue(template, parameters, studio)
    return isTranslated(translations, type) ? { ...value, language: languageFor(translations!, params.language ?? value.language) } : value
  })
}

interface LoadedPaneProps extends DocumentPaneProps {
  /** The same document in other languages. */
  versions: Version[]
  others: Editor[]
  state: ReturnType<typeof useDocument>
  doc: Json
}
function LoadedPane(pane: LoadedPaneProps) {
  const { id, type, singleton, views, params, setParams, backHref, referenceHref, translationHref, focus: requested, state, doc } = pane
  const studio = useStudio()
  const { currentUser: user, perspective } = studio
  const schemaType = studio.schema.getDocument(type)!
  const { record, markers, saveState, flush, edit } = state
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [version, setVersion] = useState(perspective)
  useEffect(() => setVersion(perspective), [perspective])
  const [source, setSource] = useState(false)
  const [focus, setFocus] = useState<{ path: Path; nonce: number }>()
  useEffect(() => { if (requested) { setFocus(requested); setVersion('draft') } }, [requested])
  const goTo = useCallback((path: Path) => { setVersion('draft'); setFocus({ path, nonce: Math.random() }) }, [])

  // The lists stay the same while the pane is open, as actions are hooks.
  const { actions, badges, inspectors } = useMemo(() => {
    const context = { documentId: id, schemaType: type }
    return { actions: studio.actions(context), badges: studio.badges(context), inspectors: studio.inspectors(context) }
  }, [studio.actions, studio.badges, studio.inspectors, id, type])
  const { busy, operations, translate, restore } = useOperations({ id, type, doc, state, setParams, backHref, referenceHref, translationHref })
  const info: DocumentActionProps = {
    id, type, schemaType, draft: doc, published: record?.published ?? null, record, singleton,
    errors: markers.filter((m) => m.level === 'error'), busy, saveState, operations, currentUser: user,
  }

  useEffect(() => {
    const save = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void flush() } }
    window.addEventListener('keydown', save)
    return () => window.removeEventListener('keydown', save)
  }, [flush])

  const showPublished = version === 'published' && !!record?.published
  // An older version is shown in the form itself, to read but not to edit.
  const past = useApi<{ content: Json }>(params.version ? `/documents/${encodeURIComponent(id)}/versions/${params.version}` : null)
  const old = params.version ? past.data?.content : undefined
  const shown = old ?? (showPublished ? record.published! : doc)
  const changed = useMemo(() => {
    if (!old) return []
    return schemaType.fields.filter((f) => !f.type.hidden && JSON.stringify(old[f.name]) !== JSON.stringify(doc[f.name]))
  }, [old, doc, schemaType])
  const readOnly = !!params.version || showPublished
    || evaluate(schemaType.readOnly, { document: doc, parent: undefined, value: doc, currentUser: user })
  const form = useMemo<FormContextValue>(() => ({
    document: shown, edit, markers: old || showPublished ? [] : markers, readOnly, user,
    version: `${version}:${state.version}:${old ? params.version : ''}`, focus, referenceHref,
  }), [shown, old, params.version, showPublished, readOnly, edit, markers, user, version, state.version, focus, referenceHref])

  const { title } = previewOf(schemaType, shown)
  const view = views.find((v) => v.id === params.view) ?? views[0]
  const inspector = inspectors.find((i) => i.name === params.inspect)
  const closeInspector = () => setParams({ inspect: undefined })
  // A field gets the focus once the window over it is gone, which puts it back where it was.
  const next = useRef<Path>(undefined)
  useEffect(() => { if (!inspector && next.current) { goTo(next.current); next.current = undefined } }, [inspector, goTo])

  return (
    <DialogContainer value={container}>
      <section ref={setContainer} aria-label={title} className="@container relative flex min-h-0 flex-1 flex-col bg-bg">
        <DocumentHeader
          info={info} others={pane.others} showPublished={showPublished} onShow={setVersion}
          backHref={backHref} maximized={pane.maximized} onMaximize={pane.onMaximize}
        >
          {isTranslated(studio.translations, type) && (
            <LanguageMenu
              id={id} document={doc} versions={pane.versions} saved={!!record} disabled={busy}
              open={(document) => navigate(translationHref(document))} create={translate}
            />
          )}
          <MoreOptions
            info={info} shown={shown} title={title} markers={markers} inspectors={inspectors}
            onInspect={(name) => setParams({ inspect: name })} onSource={() => setSource(true)} flush={flush}
          />
        </DocumentHeader>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {views.length > 1 && (
            <div className="shrink-0 border-b border-line px-3 py-2">
              <Tabs label="Views" tabs={views} value={view.id} onChange={(v) => setParams({ view: v === views[0].id ? undefined : v })} />
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {view.type === 'component'
              ? <view.component documentId={id} schemaType={type} draft={doc} published={info.published} options={view.options ?? {}} />
              : (
                <DocumentForm
                  info={info} state={state} others={pane.others} form={form} title={title}
                  old={params.version ? { loaded: !!old, error: past.error, changed } : null}
                  onField={(name) => setFocus({ path: [name], nonce: Math.random() })}
                />
              )}
          </div>
        </div>

        <footer className="flex h-14 shrink-0 items-center gap-3 border-t border-line px-3">
          {params.version ? (
            <RestoreBar
              inspectors={inspectors} disabled={!old || !changed.length || busy || saveState === 'conflict'}
              setParams={setParams} restore={() => void restore(params.version)}
            />
          ) : <StatusBar info={info} actions={actions} badges={badges} />}
        </footer>

        {inspector && (
          <Dialog side title={inspector.title} onClose={closeInspector}>
            <inspector.component
              {...info} markers={markers} params={params} setParams={setParams} onClose={closeInspector}
              focus={(path) => { next.current = path; setParams({ inspect: undefined, version: undefined }) }}
            />
          </Dialog>
        )}
        {source && <SourceDialog id={id} title={title} record={record} draft={doc} onClose={() => setSource(false)} />}
      </section>
    </DialogContainer>
  )
}

/** The JSON of a document, for developers. */
function SourceDialog({ id, title, record, draft, onClose }: { id: string; title: string; record: DocumentRecord | null; draft: Json; onClose: () => void }) {
  return (
    <Dialog wide title={<>Inspecting <em className="not-italic text-muted-foreground">{title}</em></>} onClose={onClose}>
      <dl className="mb-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1">
        <dt className="text-muted-foreground">ID</dt><dd className="font-mono">{id}</dd>
        <dt className="text-muted-foreground">Revision</dt><dd className="font-mono">{record?.rev ?? 'not saved'}</dd>
        <dt className="text-muted-foreground">Published</dt><dd>{record?.publishedAt ? new Date(record.publishedAt).toLocaleString() : 'never'}</dd>
      </dl>
      <div className={record?.published ? 'grid gap-5 @3xl:grid-cols-2' : ''}>
        <JsonView title="Draft" value={draft} />
        {record?.published && <JsonView title="Published" value={record.published} />}
      </div>
    </Dialog>
  )
}

const JsonView = ({ title, value }: { title: string; value: unknown }) => (
  <div className="min-w-0">
    <h3 className="mb-2 font-medium">{title}</h3>
    <pre className="overflow-x-auto rounded-md bg-hover p-3 text-xs leading-5">{JSON.stringify(value, null, 2)}</pre>
  </div>
)
