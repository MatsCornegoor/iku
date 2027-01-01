'use client'
import { ArrowLeftIcon, ClipboardIcon, CodeIcon, Columns2Icon, EllipsisIcon, ExternalLinkIcon, EyeIcon, Maximize2Icon, MessageCircleIcon, Minimize2Icon, XIcon } from 'lucide-react'
import { rememberPreviewed } from '../core/editing.js'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type Path, randomKey } from '../core/paths.js'
import type { DocumentRecord, Json } from '../core/content-store.js'
import { isTranslated } from '../core/translations.js'
import type { Editor } from '../core/presence.js'
import { evaluate } from '../core/schema/index.js'
import { previewOf } from '../core/preview.js'
import { announceChange, ApiError, change, relativeTime } from './api.js'
import { type DocumentActionProps, type DocumentOperations, templateValue } from './config.js'
import { Link, navigate, useStudio } from './context.js'
import { historyInspector } from './history.js'
import { Fields, FormProvider, type FormContextValue } from './form.js'
import { withNewKeys } from './keys.js'
import { hasChat, useLocations } from './locations.js'
import type { View } from './structure.js'
import { Avatar, Badge, Button, Dialog, DialogContainer, Icon, IconButton, Loading, Menu, type MenuEntry, Notice, Tabs, type Tone, Tooltip, useToast, StatusDot } from './ui.js'
import { languageFor, LanguageMenu, useTranslations, type Version } from './translations.js'
import { useApi } from './use-data.js'
import { usePresence } from './use-presence.js'
import { useDocument } from './use-document.js'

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
  const { id, type, singleton, params } = props
  const studio = useStudio()
  const template = studio.templates.find((t) => t.id === params.template && t.schemaType === type) ?? (singleton || params.template ? studio.templates.find((t) => t.id === type) : undefined)
  const state = useDocument({
    id, type,
    initial: template && (() => { let parameters; try { parameters = JSON.parse(params.parameters ?? '{}') } catch { /* A broken address still opens. */ } const value = templateValue(template, parameters, studio); return isTranslated(studio.translations, type) ? { ...value, language: languageFor(studio.translations!, params.language ?? value.language) } : value }),
  })
  const versions = useTranslations(id, type)
  const toast = useToast()
  // Asked here, next to the document itself, so that both arrive in one call.
  const others = usePresence({ id, dirty: state.saveState === 'dirty' || state.saveState === 'saving', currentRev: state.currentRev, catchUp: state.catchUp, onCatchUp: () => toast('Updated with changes made by someone else') })
  if (state.loadError) return <div className="p-5"><Notice><span className="flex-1">{state.loadError}</span><Link href={props.backHref} className="underline">Go back</Link></Notice></div>
  return state.doc ? <LoadedPane {...props} versions={versions} others={others} state={state} doc={state.doc} /> : <Loading />
}

function LoadedPane({ id, type, singleton, views, params, setParams, backHref, referenceHref, maximized, onMaximize, translationHref, focus: requested, versions, others, state, doc }: DocumentPaneProps & { versions: Version[]; others: Editor[]; state: ReturnType<typeof useDocument>; doc: Record<string, any> }) {
  const studio = useStudio()
  const { currentUser: user, perspective, productionUrl } = studio
  const schemaType = studio.schema.getDocument(type)!
  const toast = useToast()
  const { record, markers, flush, act, edit } = state
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [version, setVersion] = useState(perspective)
  useEffect(() => setVersion(perspective), [perspective])
  const [inspecting, setInspecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [focus, setFocus] = useState<{ path: Path; nonce: number }>()
  useEffect(() => { if (requested) { setFocus(requested); setVersion('draft') } }, [requested])
  const goTo = useCallback((path: Path) => { setVersion('draft'); setFocus({ path, nonce: Math.random() }) }, [])

  // The lists stay the same while the pane is open, as actions are hooks.
  const { actions, badges, inspectors } = useMemo(() => {
    const context = { documentId: id, schemaType: type }
    return { actions: studio.actions(context), badges: studio.badges(context), inspectors: studio.inspectors(context) }
  }, [studio.actions, studio.badges, studio.inspectors, id, type])

  const run = useCallback(async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try { await work(); toast(done) } catch (error) {
      toast((error as Error).message, 'danger')
      if (error instanceof ApiError && error.code === 'referenced') setParams({ inspect: 'used-by' })
    } finally { setBusy(false) }
  }, [toast, setParams])
  const operations: DocumentOperations = {
    patch: edit,
    publish: () => run(async () => {
      // A new document nobody typed in yet has not been saved.
      if (!record) edit([], { ...doc })
      await act('publish')
    }, 'The document was published'),
    unpublish: () => run(() => act('unpublish'), 'The document was unpublished'),
    discardChanges: () => run(() => act('discard'), 'All changes since last publish have been discarded'),
    duplicate: () => run(async () => {
      const copy = `${randomKey()}${randomKey()}`
      const { slug: _slug, translationGroup: _group, ...rest } = withNewKeys(doc)
      await change(`/documents/${copy}`, { method: 'PUT', body: { draft: rest, rev: null } })
      announceChange()
      navigate(studio.documentHref(type, copy) ?? referenceHref(type, copy))
    }, 'The document was duplicated'),
    remove: () => run(async () => {
      await change(`/documents/${id}`, { method: 'DELETE' })
      state.forget()
      announceChange()
      navigate(backHref)
    }, 'The document was deleted'),
  }
  const errors = markers.filter((m) => m.level === 'error')
  const props: DocumentActionProps = { id, type, schemaType, draft: doc, published: record?.published ?? null, record, singleton, errors, busy, saveState: state.saveState, operations, currentUser: user }

  useEffect(() => {
    const save = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); void flush() } }
    window.addEventListener('keydown', save)
    return () => window.removeEventListener('keydown', save)
  }, [flush])

  const editors = [...new Set(others.filter((o) => o.editing).map((o) => nameOf(o, user.id)))]

  const showPublished = version === 'published' && !!record?.published
  // An older version is shown in the form itself, to read but not to edit.
  const past = useApi<{ content: Json }>(params.version ? `/documents/${encodeURIComponent(id)}/versions/${params.version}` : null)
  const old = params.version ? past.data?.content : undefined
  const shown = old ?? (showPublished ? record.published! : doc)
  const changed = useMemo(() => (old ? schemaType.fields.filter((f) => !f.type.hidden && JSON.stringify(old[f.name]) !== JSON.stringify(doc[f.name])) : []), [old, doc, schemaType])
  const readOnly = !!params.version || showPublished || evaluate(schemaType.readOnly, { document: doc, parent: undefined, value: doc, currentUser: user })
  const form = useMemo<FormContextValue>(() => ({
    document: shown, edit, markers: old || showPublished ? [] : markers, readOnly, user, version: `${version}:${state.version}:${old ? params.version : ''}`, focus, referenceHref,
  }), [shown, old, params.version, showPublished, readOnly, edit, markers, user, version, state.version, focus, referenceHref])

  const preview = previewOf(schemaType, shown)
  const view = views.find((v) => v.id === params.view) ?? views[0]
  const inspector = inspectors.find((i) => i.name === params.inspect)
  const draftUrl = record && productionUrl(doc)
  const liveUrl = record?.published ? productionUrl(record.published) : null
  const openPreview = async () => {
    const tab = window.open('about:blank')
    await flush()
    if (!tab) return
    rememberPreviewed(tab, draftUrl!, id)
    tab.location.href = `/api/cms/preview?path=${encodeURIComponent(draftUrl!)}`
  }
  const locations = useLocations({ ...shown, _id: id, _type: type }, preview.title)
  const tones = new Map(inspectors.map((i) => [i.name, i.tone?.({ markers })]))
  const alert = (['critical', 'caution'] as const).find((tone) => [...tones.values()].includes(tone)) ?? [...tones.values()].find(Boolean)
  // A field gets the focus once the window over it is gone, which puts it back where it was.
  const next = useRef<Path>(undefined)
  useEffect(() => { if (!inspector && next.current) { goTo(next.current); next.current = undefined } }, [inspector, goTo])
  const groups: MenuEntry[][] = [[
    ...(record ? locations.map((l) => ({ label: `Edit ${locations.length === 1 ? '' : `“${l.title}” `}${hasChat(studio) ? 'with the assistant' : 'next to the page'}`, icon: hasChat(studio) ? MessageCircleIcon : Columns2Icon, onSelect: () => navigate(l.href) })) : []),
    ...(draftUrl ? [{ label: 'Open preview', icon: EyeIcon, onSelect: openPreview }] : []),
    ...(liveUrl ? [{ label: 'View live page', icon: ExternalLinkIcon, onSelect: () => void window.open(liveUrl) }] : []),
  ], inspectors.map((i) => ({ label: i.title, icon: i.icon, dot: toneDot(tones.get(i.name)), onSelect: () => setParams({ inspect: i.name }) })),
    studio.dev ? [
      { label: 'Inspect', icon: CodeIcon, onSelect: () => setInspecting(true) },
      { label: 'Copy document ID', icon: ClipboardIcon, onSelect: () => void navigator.clipboard.writeText(id).then(() => toast('Document ID copied'), () => toast('The browser blocked copying', 'danger')) },
    ] : [],
  ]
  const options = groups.filter((g) => g.length).flatMap((g, i): MenuEntry[] => (i ? ['divider', ...g] : g))

  return (
    <DialogContainer value={container}>
      <section ref={setContainer} aria-label={preview.title} className="@container relative flex min-h-0 flex-1 flex-col bg-bg">
        {/* Always one row: a narrow pane shows less of what is in it. */}
        <header className="flex h-14 shrink-0 items-center justify-end gap-2 border-b border-line px-3 @max-xl:gap-0.5 @max-lg:px-2">
          <Link href={backHref} aria-label="Back" className="rounded-lg p-1.5 hover:bg-hover sm:hidden"><Icon icon={ArrowLeftIcon} className="size-5" /></Link>
          <div role="group" aria-label="Version" className="flex min-w-0 flex-1 gap-1">
            <VersionChip tone="positive" selected={showPublished} disabled={!record?.published} onClick={() => setVersion('published')} title={record?.publishedAt ? `Published on ${new Date(record.publishedAt).toLocaleString()}` : 'Not published'}>Published</VersionChip>
            <VersionChip tone="caution" selected={!showPublished} onClick={() => setVersion('draft')} title={record ? `Edited ${new Date(record.updatedAt).toLocaleString()}` : 'Not saved yet'}>Draft</VersionChip>
          </div>
          {others.length > 0 && (
            <ul aria-label="Also here" className="flex -space-x-1.5 pl-1.5 @max-xl:mr-1.5 @max-xl:[&>li:nth-child(n+2)]:hidden">
              {others.slice(0, 4).map((o) => <li key={o.client}><Tooltip text={`${nameOf(o, user.id)} ${o.editing ? 'is editing' : 'has this open'}`}><span className="block rounded-full ring-2 ring-bg"><Avatar name={o.name} /></span></Tooltip></li>)}
            </ul>
          )}
          {isTranslated(studio.translations, type) && (
            <LanguageMenu
              id={id} document={doc} versions={versions} saved={!!record} disabled={busy}
              open={(document) => navigate(translationHref(document))}
              create={(language) => run(async () => {
                if (!(await flush())) throw new Error('Your latest changes could not be saved, so no translation was made')
                const { id: _id, draft } = await change<DocumentRecord>(`/documents/${id}/translations`, { method: 'POST', body: { language } })
                announceChange()
                navigate(translationHref({ ...draft, _id }))
              }, 'The translation was created as a copy')}
            />
          )}
          {options.length > 0 && (
            <span className="relative flex">
              <Menu trigger={(p) => <IconButton label="More options" icon={EllipsisIcon} {...p} />} items={options} />
              {alert && <span className={`pointer-events-none absolute right-0.5 top-0.5 size-2 rounded-full border border-bg ${toneDot(alert)}`} />}
            </span>
          )}
          {onMaximize && <IconButton label={maximized ? 'Show other panes' : 'Focus this document'} icon={maximized ? Minimize2Icon : Maximize2Icon} onClick={onMaximize} className="max-sm:hidden" />}
          <Tooltip text="Close document"><Link href={backHref} aria-label="Close document" className="grid size-8 place-items-center rounded-lg text-soft hover:bg-hover max-sm:hidden"><Icon icon={XIcon} /></Link></Tooltip>
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {views.length > 1 && <div className="shrink-0 border-b border-line px-3 py-2"><Tabs label="Views" tabs={views} value={view.id} onChange={(v) => setParams({ view: v === views[0].id ? undefined : v })} /></div>}
          {view.type === 'component'
            ? <div className="min-h-0 flex-1 overflow-y-auto"><view.component documentId={id} schemaType={type} draft={doc} published={record?.published ?? null} options={view.options ?? {}} /></div>
            : (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto max-w-[720px] px-5 pb-20 pt-8 @2xl:px-8">
                  {editors.length > 0 && state.saveState !== 'conflict' && (
                    <p role="status" className="mb-8 rounded-md bg-tint px-3 py-2 text-on-tint">
                      <strong className="font-medium">{new Intl.ListFormat('en').format(editors)} {editors.length === 1 ? 'is' : 'are'} editing this document.</strong> Their changes appear here while you are not typing.
                    </p>
                  )}
                  {state.saveState === 'conflict' && (
                    <div className="mb-8">
                      <Notice>
                        <span className="min-w-56 flex-1">Someone else changed this document while you were editing. Your latest changes are not saved.</span>
                        <Button onClick={() => void state.resolveConflict('theirs')}>Load their version</Button>
                        <Button tone="critical" onClick={() => void state.resolveConflict('mine').catch((e) => toast(e.message, 'danger'))}>Overwrite with mine</Button>
                      </Notice>
                    </div>
                  )}
                  {state.saveState === 'error' && <div className="mb-8"><Notice><span className="flex-1">{state.saveError}</span><Button onClick={() => void flush()}>Try again</Button></Notice></div>}
                  {past.error && params.version && <div className="mb-8"><Notice>{past.error.message}</Notice></div>}
                  {old && (
                    <p role="status" className="mb-8 rounded-md bg-tint px-3 py-2 text-on-tint">
                      <strong className="font-medium">This is an older version.</strong> {changed.length ? <>Different from the current draft: {changed.map((f, i) => <span key={f.name}>{i > 0 && ', '}<button type="button" className="underline" onClick={() => setFocus({ path: [f.name], nonce: Math.random() })}>{f.type.title}</button></span>)}.</> : 'It is the same as the current draft.'}
                    </p>
                  )}
                  <div className="mb-10">
                    {!singleton && <p className="mb-2 text-muted-foreground">{schemaType.title}</p>}
                    <h2 className="text-balance text-2xl font-bold leading-8 @2xl:text-[28px] @2xl:leading-9">{singleton ? schemaType.title : preview.title}</h2>
                  </div>
                  {/* Tells the browser which language to check the spelling in. */}
                  <div lang={typeof shown.language === 'string' ? shown.language : undefined}><FormProvider value={form}><Fields type={schemaType} value={shown} path={[]} /></FormProvider></div>
                </div>
              </div>
            )}
        </div>

        <footer className="flex h-14 shrink-0 items-center gap-3 border-t border-line px-3">
          {params.version ? <>
            <p className="min-w-0 flex-1 truncate pl-2 text-muted-foreground">Restoring changes the draft, not what is live</p>
            {inspectors.includes(historyInspector) && <IconButton label="Other versions" icon={historyInspector.icon} onClick={() => setParams({ inspect: historyInspector.name })} />}
            <Button onClick={() => setParams({ version: undefined })}>Back to current</Button>
            <Button mode="default" disabled={!old || !changed.length || busy || state.saveState === 'conflict'} onClick={() => void run(async () => { await act('restore', { version: Number(params.version) }); setParams({ version: undefined }) }, 'The older version is now the draft')}>Restore this version</Button>
          </> : <>
            <SaveStatus state={state.saveState} updatedAt={record?.updatedAt} published={!!record?.published && !record.hasChanges} />
            <Badges badges={badges} props={props} />
            <span className="flex-1" />
            <Actions actions={actions} props={props} />
          </>}
        </footer>

        {inspector && (
          <Dialog side title={inspector.title} onClose={() => setParams({ inspect: undefined })}>
            <inspector.component {...props} markers={markers} focus={(path) => { next.current = path; setParams({ inspect: undefined, version: undefined }) }} params={params} setParams={setParams} onClose={() => setParams({ inspect: undefined })} />
          </Dialog>
        )}
        {inspecting && (
          <Dialog wide title={<>Inspecting <em className="not-italic text-muted-foreground">{preview.title}</em></>} onClose={() => setInspecting(false)}>
            <dl className="mb-5 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1">
              <dt className="text-muted-foreground">ID</dt><dd className="font-mono">{id}</dd>
              <dt className="text-muted-foreground">Revision</dt><dd className="font-mono">{record?.rev ?? 'not saved'}</dd>
              <dt className="text-muted-foreground">Published</dt><dd>{record?.publishedAt ? new Date(record.publishedAt).toLocaleString() : 'never'}</dd>
            </dl>
            <div className={record?.published ? 'grid gap-5 @3xl:grid-cols-2' : ''}>
              <JsonView title="Draft" value={doc} />
              {record?.published && <JsonView title="Published" value={record.published} />}
            </div>
          </Dialog>
        )}
      </section>
    </DialogContainer>
  )
}

const toneDot = (tone?: Tone) => tone && (tone === 'critical' ? 'bg-danger-solid' : tone === 'caution' ? 'bg-warn-dot' : 'bg-brand')

const nameOf = (other: Editor, userId: string) => (other.userId === userId ? 'You, in another tab,' : other.name)

const CHIP = { positive: ['bg-good-tint text-good', 'published'], caution: ['bg-warn-tint text-warn', 'draft'] } as const
const VersionChip = ({ tone, selected, disabled, title, onClick, children }: { tone: keyof typeof CHIP; selected: boolean; disabled?: boolean; title: string; onClick: () => void; children: ReactNode }) => (
  <Tooltip text={title}>
    <button type="button" aria-pressed={selected} disabled={disabled} onClick={onClick} className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-medium disabled:text-faint ${selected ? `border-transparent ${CHIP[tone][0]}` : 'border-line text-soft enabled:hover:bg-hover'}`}>
      <StatusDot status={CHIP[tone][1]} className={`size-2 ${disabled ? 'opacity-30' : ''}`} /><span className={selected ? '' : '@max-[25rem]:sr-only'}>{children}</span>
    </button>
  </Tooltip>
)

function SaveStatus({ state, updatedAt, published }: { state: string; updatedAt?: number; published: boolean }) {
  // "5 minutes ago" has to move on by itself.
  const [, tick] = useState(0)
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(timer) }, [])
  const text = state === 'dirty' || state === 'saving' ? 'Saving…' : state !== 'saved' ? 'Not saved' : updatedAt ? `${published ? 'Published' : 'Edited'} ${relativeTime(updatedAt)}` : 'Not saved yet'
  return <p role="status" className={`truncate pl-2 ${state === 'error' || state === 'conflict' ? 'text-danger' : 'text-muted-foreground'}`}>{text}</p>
}

function Badges({ badges, props }: { badges: ReturnType<ReturnType<typeof useStudio>['badges']>; props: DocumentActionProps }) {
  return badges.map((badge) => badge(props)).map((b, i) => b && <Badge key={i} tone={b.tone} title={b.title}>{b.label}</Badge>)
}

/** The first action is the button, the others are in the menu next to it. */
function Actions({ actions, props }: { actions: ReturnType<ReturnType<typeof useStudio>['actions']>; props: DocumentActionProps }) {
  // Actions are hooks. The list never changes while this is mounted, so their order is stable.
  const [main, ...rest] = actions.flatMap((action) => action(props) ?? [])
  const latest = [main, ...rest].filter(Boolean)
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const hit = latest.find((a) => a.shortcut && !a.disabled && matches(a.shortcut, e))
      if (hit) { e.preventDefault(); hit.onHandle() }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })
  return (
    <>
      {main && (
        <Tooltip text={(main.title || main.shortcut) && <>{main.title} {main.shortcut && <kbd className="font-sans text-muted-foreground">{main.shortcut}</kbd>}</>}>
          <Button mode="default" tone={main.tone} icon={main.icon} disabled={main.disabled} onClick={main.onHandle}>{main.label}</Button>
        </Tooltip>
      )}
      {rest.length > 0 && (
        <Menu
          side="top-end" trigger={(p) => <IconButton label="Document actions" icon={EllipsisIcon} {...p} />}
          items={rest.map((a) => ({ label: a.label, icon: a.icon, danger: a.tone === 'critical', disabled: a.disabled, hint: a.shortcut, onSelect: a.onHandle }))}
        />
      )}
      {latest.map(({ dialog, label }) => dialog && (dialog.type === 'confirm' ? (
        <Dialog
          key={label} title={dialog.title} onClose={dialog.onCancel}
          footer={<><Button mode="bleed" onClick={dialog.onCancel}>Cancel</Button><Button mode="default" tone={dialog.tone} onClick={dialog.onConfirm}>{dialog.confirmLabel}</Button></>}
        >{dialog.message}</Dialog>
      ) : <Dialog key={label} title={dialog.title} onClose={dialog.onClose} footer={dialog.footer}>{dialog.content}</Dialog>))}
    </>
  )
}
/** Compares physical keys, as Alt changes the character on many keyboards. */
function matches(shortcut: string, e: KeyboardEvent) {
  const keys = shortcut.toLowerCase().split('+')
  const key = keys.at(-1)!
  return e.ctrlKey === keys.includes('ctrl') && e.altKey === keys.includes('alt') && e.shiftKey === keys.includes('shift') && e.metaKey === keys.includes('cmd') && (e.key.toLowerCase() === key || e.code === `Key${key.toUpperCase()}`)
}

const JsonView = ({ title, value }: { title: string; value: unknown }) => (
  <div className="min-w-0"><h3 className="mb-2 font-medium">{title}</h3><pre className="overflow-x-auto rounded-md bg-hover p-3 text-xs leading-5">{JSON.stringify(value, null, 2)}</pre></div>
)
