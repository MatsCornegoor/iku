import type { ComponentType, ReactNode } from 'react'
import type { ResolvedConfig } from '../core/config.js'
import type { DocumentRecord, Json } from '../core/content-store.js'
import type { Path } from '../core/paths.js'
import type { Translations } from '../core/translations.js'
import { type CurrentUser, type FormComponents, initialValueOf, type Marker, type Schema, type SchemaType } from '../core/schema/index.js'
import { type Builder, createStructureBuilder, type DefaultDocumentNode, type StructureBuilder, type StructureContext, type StructureNode, unwrap } from './structure.js'
import type { IconType, Tone } from './ui.js'

/** A list to add, or a function that gets the list so far and returns the new one. */
export type Composable<T, C> = T[] | ((previous: T[], context: C) => T[])

export interface ConfigContext {
  schema: Schema
  currentUser: CurrentUser
  /** Developer mode: on under `next dev`, or with `IKU_DEV=1`. For things editors do not need to see. */
  dev: boolean
}
export interface DocumentContext extends ConfigContext { documentId: string; schemaType: string }

export interface Tool {
  /** Becomes the address: /admin/<name>. */
  name: string
  title: string
  icon?: IconType
  component: ComponentType<{ tool: Tool }>
  /** Set to false when the switch between drafts and published content does nothing here. */
  perspective?: boolean
  options?: any
}

/** What a tool puts in the sidebar, by giving `options.navigation`. */
export interface Navigation { title: string; items: ({ id: string; title: string; icon: IconType; href: string } | { divider: true; title?: string })[] }

/** A starting point for new documents. */
export interface Template {
  id: string
  title: string
  schemaType: string
  description?: string
  icon?: IconType
  /** Names of the parameters `value` needs. Such a template is only offered where a list passes them. */
  parameters?: string[]
  value: Json | ((parameters: any, context: ConfigContext) => Json)
}

export interface DocumentOperations {
  patch: (path: Path, value: unknown) => void
  publish: () => Promise<void>
  unpublish: () => Promise<void>
  discardChanges: () => Promise<void>
  duplicate: () => Promise<void>
  remove: () => Promise<void>
}
export interface DocumentActionProps {
  id: string
  type: string
  schemaType: SchemaType
  draft: Json
  published: Json | null
  /** Null until the document is saved for the first time. */
  record: DocumentRecord | null
  singleton: boolean
  errors: Marker[]
  /** An operation is running. */
  busy: boolean
  /** Edits are waiting to be saved, or the last save failed. */
  saveState: 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
  operations: DocumentOperations
  currentUser: CurrentUser
}
export type ActionDialog =
  | { type: 'confirm'; title: string; message: ReactNode; confirmLabel: string; tone?: Tone; onConfirm: () => void; onCancel: () => void }
  | { type: 'dialog'; title: string; content: ReactNode; footer?: ReactNode; onClose: () => void }
export interface DocumentActionDescription {
  label: string
  icon?: IconType
  tone?: Tone
  title?: ReactNode
  disabled?: boolean
  /** For example `Ctrl+Alt+P`. */
  shortcut?: string
  onHandle: () => void
  dialog?: ActionDialog | null | false
}
/** A React hook: it may use state. Return null to leave the action out. The first action is the main button. */
export interface DocumentActionComponent { (props: DocumentActionProps): DocumentActionDescription | null; action?: string }
export type DocumentBadgeComponent = (props: DocumentActionProps) => { label: string; title?: string; tone?: Tone } | null

export interface InspectorProps extends DocumentActionProps {
  markers: Marker[]
  /** Closes the window and goes to a field. */
  focus: (path: Path) => void
  onClose: () => void
  /** What this pane keeps in the address. */
  params: Record<string, string>
  setParams: (patch: Record<string, string | undefined>) => void
}
/** In the menu above a document. Opens in a panel over the right of the document, with its title. */
export interface DocumentInspector {
  name: string
  title: string
  icon: IconType
  component: ComponentType<InspectorProps>
  /** Shown as a dot in the menu and on its button. */
  tone?: (props: { markers: Marker[] }) => Tone | undefined
}
export interface FieldActionProps { document: Json; path: Path; type: SchemaType; value: any; readOnly: boolean; onChange: (value: unknown) => void }
export interface FieldAction { name: string; title: string; icon?: IconType; hidden?: (props: FieldActionProps) => boolean; onAction: (props: FieldActionProps) => void | Promise<void> }

type Wrap<P = object> = ComponentType<P & { renderDefault: () => ReactNode }>
export interface StudioComponents {
  layout?: Wrap
  navbar?: Wrap
  toolMenu?: Wrap<{ tools: Tool[]; activeTool?: Tool }>
  logo?: Wrap
}

export interface PluginOptions {
  name: string
  plugins?: PluginOptions[]
  tools?: Composable<Tool, ConfigContext>
  templates?: Composable<Template, ConfigContext>
  document?: {
    actions?: Composable<DocumentActionComponent, DocumentContext>
    badges?: Composable<DocumentBadgeComponent, DocumentContext>
    inspectors?: Composable<DocumentInspector, DocumentContext>
    /** Limits what the "new document" buttons offer. `schemaType` is set for a button above a list. */
    newDocumentOptions?: (previous: Template[], context: ConfigContext & { schemaType?: string }) => Template[]
    /** The public address of a document. Defaults to `routes` in `iku.config.ts`. */
    productionUrl?: (previous: string | null, context: ConfigContext & { document: Json }) => string | null
  }
  form?: { components?: FormComponents; fieldActions?: Composable<FieldAction, ConfigContext> }
  studio?: { components?: StudioComponents }
}
export interface StudioConfig extends Omit<PluginOptions, 'name'> {
  title?: string
  icon?: IconType
  /** Shows who else has a document open, checking every `seconds` (60 by default, at least 15). `false` turns it off. */
  presence?: false | { seconds?: number }
}

export const defineStudio = (config: StudioConfig): StudioConfig => config
/** `definePlugin({...})` or `definePlugin((options) => ({...}))`; both give a function to call in `plugins`. */
export function definePlugin<O = void>(plugin: PluginOptions | ((options: O) => PluginOptions)): (options: O) => PluginOptions {
  return typeof plugin === 'function' ? plugin : () => plugin
}

export interface StructureOptions {
  name?: string
  title?: string
  icon?: IconType
  structure?: (S: StructureBuilder, context: StructureContext) => StructureNode | Builder<StructureNode>
  defaultDocumentNode?: DefaultDocumentNode
  /** Document types that belong to this tool. A structure that is not written out leaves them to it. */
  ownTypes?: string[]
}

export interface Studio extends ConfigContext {
  title: string
  logo?: string
  icon?: IconType
  /** Seconds between checks for other editors, or null when that is off. */
  presenceSeconds: number | null
  /** Versions kept per document; 0 when history is off. */
  history: number
  /** Languages and translated types, or null when the site has one language. */
  translations: Translations | null
  tools: Tool[]
  templates: Template[]
  actions: (context: { documentId: string; schemaType: string }) => DocumentActionComponent[]
  badges: (context: { documentId: string; schemaType: string }) => DocumentBadgeComponent[]
  inspectors: (context: { documentId: string; schemaType: string }) => DocumentInspector[]
  newDocumentOptions: (schemaType?: string) => Template[]
  productionUrl: (document: Json) => string | null
  /** From the outside in: later plugins wrap earlier ones, and the config itself comes last. */
  formComponents: { [K in keyof FormComponents]-?: NonNullable<FormComponents[K]>[] }
  fieldActions: FieldAction[]
  components: { [K in keyof StudioComponents]-?: NonNullable<StudioComponents[K]>[] }
}

/** Flattens plugins and applies every extension in order: plugins first, the config itself last. */
export function resolveStudio(
  cms: ResolvedConfig, config: StudioConfig, currentUser: CurrentUser,
  pathFor: (config: ResolvedConfig, document: Json) => string | null, dev = false,
): Studio {
  const { schema, title } = cms
  const base: ConfigContext = { schema, currentUser, dev }
  const flatten = (plugin: PluginOptions): PluginOptions[] => [...(plugin.plugins ?? []).flatMap(flatten), plugin]
  const all = flatten({ name: 'studio', ...config })
  const compose = <T, C>(pick: (p: PluginOptions) => Composable<T, C> | undefined, context: C, initial: T[] = []) =>
    all.reduce<T[]>((list, plugin) => { const next = pick(plugin); return typeof next === 'function' ? next(list, context) : [...list, ...(next ?? [])] }, initial)
  const unique = (kind: string, names: string[]) => {
    const twice = names.find((n, i) => names.indexOf(n) !== i)
    if (twice) throw new Error(`Studio: two ${kind} are called "${twice}"`)
  }
  const chain = <T>(pick: (p: PluginOptions) => T | undefined) => all.flatMap((p) => { const found = pick(p); return found ? [found] : [] }).reverse()

  const tools = compose((p) => p.tools, base)
  if (tools.some((t) => t.name === 'settings')) throw new Error('Studio: a tool cannot be called "settings", because the studio has its own settings page')
  unique('tools', tools.map((t) => t.name))
  const templates = compose((p) => p.templates, base, schema.documentTypes.map((t): Template => ({ id: t.name, title: t.title, schemaType: t.name, icon: t.icon, value: () => initialValueOf(t, base) })))
  unique('templates', templates.map((t) => t.id))
  for (const t of templates) if (!schema.getDocument(t.schemaType)) throw new Error(`Studio: template "${t.id}" uses unknown document type "${t.schemaType}"`)

  return {
    ...base, title: config.title ?? title, logo: cms.logo, icon: config.icon, tools, translations: cms.translations, history: cms.history,
    templates,
    presenceSeconds: config.presence === false ? null : Math.min(600, Math.max(15, config.presence?.seconds ?? 60)),
    actions: (c) => compose((p) => p.document?.actions, { ...base, ...c }),
    badges: (c) => compose((p) => p.document?.badges, { ...base, ...c }),
    inspectors: (c) => compose((p) => p.document?.inspectors, { ...base, ...c }).filter((i) => i.name !== 'history' || cms.history),
    newDocumentOptions: (schemaType) => all.reduce(
      (list, p) => p.document?.newDocumentOptions?.(list, { ...base, schemaType }) ?? list,
      templates.filter((t) => !t.parameters?.length && (!schemaType || t.schemaType === schemaType)),
    ),
    productionUrl: (document) => all.reduce<string | null>((url, p) => (p.document?.productionUrl ? p.document.productionUrl(url, { ...base, document }) : url), pathFor(cms, document)),
    formComponents: { input: chain((p) => p.form?.components?.input), field: chain((p) => p.form?.components?.field), item: chain((p) => p.form?.components?.item), preview: chain((p) => p.form?.components?.preview) },
    fieldActions: compose((p) => p.form?.fieldActions, base),
    components: { layout: chain((p) => p.studio?.components?.layout), navbar: chain((p) => p.studio?.components?.navbar), toolMenu: chain((p) => p.studio?.components?.toolMenu), logo: chain((p) => p.studio?.components?.logo) },
  }
}

export function templateValue(template: Template, parameters: unknown, context: ConfigContext): Json {
  const value = typeof template.value === 'function' ? template.value(parameters ?? {}, context) : structuredClone(template.value)
  // Field defaults still apply to whatever the template leaves out.
  return { ...initialValueOf(context.schema.getDocument(template.schemaType)!, context), ...value, _type: template.schemaType }
}

export function buildStructure(options: StructureOptions, context: StructureContext & { tools?: Tool[] }) {
  const S = createStructureBuilder(context.schema, context.tools?.flatMap((t) => t.options?.ownTypes ?? []))
  const root = unwrap<StructureNode>(options.structure?.(S, context) ?? S.defaults())
  const defaultDocument = (schemaType: string, documentId: string) => {
    const custom = options.defaultDocumentNode?.(S, { ...context, schemaType, documentId })
    return { ...(custom ? unwrap(custom) : S.document().node), schemaType, documentId }
  }
  return { root, defaultDocument }
}
