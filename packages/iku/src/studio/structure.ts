import type { ComponentType } from 'react'
import type { CurrentUser, Filter, Schema } from '../core/schema/index.js'
import type { IconType } from './ui.js'

/**
 * The structure builder, with the same shape as Sanity's `S`. Builders are immutable: every call
 * returns a new one. Lists nest without limit, and a child may be a function of the clicked id.
 */
export interface StructureContext { schema: Schema; currentUser: CurrentUser }
export type Ordering = { field: string; direction: 'asc' | 'desc' }[]
export type StructureNode = ListNode | DocumentListNode | DocumentNode | ComponentNode
export type Child = StructureNode | Builder<StructureNode> | ((id: string, context: StructureContext) => ChildResult)
export type ChildResult = StructureNode | Builder<StructureNode> | undefined | Promise<StructureNode | Builder<StructureNode> | undefined>

export interface ListItemNode { type: 'listItem'; id: string; title: string; icon?: IconType; child?: Child }
export interface DividerNode { type: 'divider'; title?: string }
export interface ListNode { type: 'list'; id: string; title: string; items: (ListItemNode | DividerNode)[] }
export interface DocumentListNode {
  type: 'documentList'; id: string; title: string; schemaTypes: string[]; filter?: Filter | string; params?: Record<string, unknown>; references?: string; ordering?: Ordering
  /** Templates offered by the "new" button. Defaults to those of the listed types; an empty list hides the button. */
  templates?: { templateId: string; parameters?: Record<string, unknown> }[]
  child?: Child
}
export interface DocumentNode { type: 'document'; id: string; title?: string; documentId: string; schemaType: string; views: View[]; singleton?: boolean }
export interface ComponentNode { type: 'component'; id: string; title: string; component: ComponentType<any>; options?: Record<string, unknown>; child?: Child }

export interface ViewProps { documentId: string; schemaType: string; draft: Record<string, any>; published: Record<string, any> | null; options: Record<string, any> }
export type View = { type: 'form'; id: string; title: string; icon?: IconType } | { type: 'component'; id: string; title: string; icon?: IconType; component: ComponentType<ViewProps>; options?: Record<string, any> }

export class Builder<T> {
  constructor(readonly node: T) {}
  protected with(patch: Partial<T>): this { return new (this.constructor as new (node: T) => this)({ ...this.node, ...patch }) }
}
export const unwrap = <T>(value: T | Builder<T>): T => (value instanceof Builder ? value.node : value)
const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

class ListItemBuilder extends Builder<ListItemNode> {
  id(id: string) { return this.with({ id }) }
  title(title: string) { return this.with({ title, id: this.node.id || slug(title) }) }
  icon(icon: IconType) { return this.with({ icon }) }
  child(child: Child) { return this.with({ child }) }
}
/** Its list carries the same title, unless `child` is replaced. */
class DocumentTypeListItemBuilder extends ListItemBuilder {
  title(title: string) {
    const { child } = this.node
    return this.with({ title, ...(child instanceof DocumentListBuilder && { child: child.title(title) }) })
  }
}
class ListBuilder extends Builder<ListNode> {
  id(id: string) { return this.with({ id }) }
  title(title: string) { return this.with({ title, id: this.node.id || slug(title) }) }
  items(items: (ListItemNode | DividerNode | Builder<ListItemNode> | Builder<DividerNode>)[]) {
    const nodes = items.map((i) => unwrap<ListItemNode | DividerNode>(i as ListItemNode))
    const ids = nodes.flatMap((n) => (n.type === 'listItem' ? [n.id] : []))
    const twice = ids.find((id, i) => !id || ids.indexOf(id) !== i)
    if (twice !== undefined) throw new Error(`Structure: list "${this.node.title}" ${twice ? `has two items with id "${twice}"` : 'has an item without a title or id'}`)
    return this.with({ items: nodes })
  }
}
class DocumentListBuilder extends Builder<DocumentListNode> {
  id(id: string) { return this.with({ id }) }
  title(title: string) { return this.with({ title, id: this.node.id || slug(title) }) }
  schemaType(...schemaTypes: string[]) { return this.with({ schemaTypes }) }
  /** `{ featured: true }`, or in GROQ: `'featured == true'`. */
  filter(filter: Filter | string) { return this.with({ filter }) }
  /** Values for `$name` in a GROQ filter. */
  params(params: Record<string, unknown>) { return this.with({ params }) }
  /** Only documents that refer to this id, in any field. */
  references(references: string) { return this.with({ references }) }
  defaultOrdering(ordering: Ordering) { return this.with({ ordering }) }
  initialValueTemplates(templates: NonNullable<DocumentListNode['templates']>) { return this.with({ templates }) }
  child(child: Child) { return this.with({ child }) }
}
class DocumentBuilder extends Builder<DocumentNode> {
  id(id: string) { return this.with({ id }) }
  title(title: string) { return this.with({ title }) }
  schemaType(schemaType: string) { return this.with({ schemaType }) }
  documentId(documentId: string) { return this.with({ documentId }) }
  views(views: (View | Builder<View>)[]) { return this.with({ views: views.map((v) => unwrap<View>(v)) }) }
}
class ComponentBuilder extends Builder<ComponentNode> {
  id(id: string) { return this.with({ id }) }
  title(title: string) { return this.with({ title, id: this.node.id || slug(title) }) }
  options(options: Record<string, unknown>) { return this.with({ options }) }
  child(child: Child) { return this.with({ child }) }
}
class ViewBuilder extends Builder<View> {
  id(id: string) { return this.with({ id }) }
  title(title: string) { return this.with({ title, id: this.node.id || slug(title) }) }
  icon(icon: IconType) { return this.with({ icon }) }
  options(options: Record<string, any>) { return this.with({ options } as Partial<View>) }
}

export type StructureBuilder = ReturnType<typeof createStructureBuilder>
/** `elsewhere` are the types that have a tool of their own. */
export function createStructureBuilder(schema: Schema, elsewhere: string[] = []) {
  const typeOf = (name: string) => {
    const type = schema.getDocument(name)
    if (!type) throw new Error(`Structure: unknown document type "${name}"`)
    return type
  }
  const S = {
    list: () => new ListBuilder({ type: 'list', id: '', title: '', items: [] }),
    listItem: () => new ListItemBuilder({ type: 'listItem', id: '', title: '' }),
    divider: (options: { title?: string } = {}): DividerNode => ({ type: 'divider', ...options }),
    documentList: () => new DocumentListBuilder({ type: 'documentList', id: '', title: '', schemaTypes: [] }),
    documentTypeList: (name: string) => new DocumentListBuilder({ type: 'documentList', id: name, title: typeOf(name).title, schemaTypes: [name] }),
    documentTypeListItem: (name: string) => {
      const type = typeOf(name)
      return new DocumentTypeListItemBuilder({ type: 'listItem', id: name, title: type.title, icon: type.icon, child: S.documentTypeList(name) })
    },
    documentTypeListItems: () => schema.documentTypes.map((t) => S.documentTypeListItem(t.name)),
    document: () => new DocumentBuilder({ type: 'document', id: 'document', documentId: '', schemaType: '', views: [{ type: 'form', id: 'editor', title: 'Editor' }] }),
    /** The same as `document`, by Sanity's older name. */
    editor: () => S.document(),
    /** For `initialValueTemplates`. */
    initialValueTemplateItem: (templateId: string, parameters?: Record<string, unknown>) => ({ templateId, parameters }),
    /** A document that exists once, such as site settings. */
    singleton: (name: string, documentId = name) => {
      const type = typeOf(name)
      return new ListItemBuilder({ type: 'listItem', id: documentId, title: type.title, icon: type.icon, child: S.document().schemaType(name).documentId(documentId) })
    },
    component: (component: ComponentType<any>) => new ComponentBuilder({ type: 'component', id: '', title: '', component }),
    view: {
      form: () => new ViewBuilder({ type: 'form', id: 'editor', title: 'Editor' }),
      component: (component: ComponentType<ViewProps>) => new ViewBuilder({ type: 'component', id: '', title: '', component }),
    },
    defaults: () => S.list().title('Content').items(schema.documentTypes.filter((t) => !elsewhere.includes(t.name)).map((t) => S.documentTypeListItem(t.name))),
  }
  return S
}

/** One pane in the address bar: `id,key=value`. */
export interface Segment { id: string; params: Record<string, string> }
export const parseSegment = (raw: string): Segment => {
  const [id, ...rest] = raw.split(',')
  return { id: decodeURIComponent(id), params: Object.fromEntries(rest.map((p) => { const [k, v = ''] = p.split('='); return [k, decodeURIComponent(v)] })) }
}
export const formatSegment = ({ id, params }: Segment) =>
  [encodeURIComponent(id), ...Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`)].join(',')

/** Finds where a document is edited: a fixed document first, then the first unfiltered list of its type, then any list. */
export function findDocument(root: StructureNode, type: string, id: string): string[] | null {
  const found: { path: string[]; rank: number }[] = []
  const walk = (node: StructureNode, path: string[]) => {
    if (node.type === 'document' && node.documentId === id) found.push({ path, rank: 0 })
    if (node.type === 'documentList' && node.schemaTypes.includes(type) && !node.child) found.push({ path: [...path, id], rank: node.filter || node.references ? 2 : 1 })
    if (node.type !== 'list') return
    for (const item of node.items) if (item.type === 'listItem' && item.child && typeof item.child !== 'function') walk(unwrap(item.child) as StructureNode, [...path, item.id])
  }
  walk(root, [])
  return found.sort((a, b) => a.rank - b.rank)[0]?.path ?? null
}

export type DefaultDocumentNode = (S: StructureBuilder, context: StructureContext & { schemaType: string; documentId: string }) => Builder<DocumentNode> | DocumentNode | undefined

/** The node behind a path segment, given its parent. Undefined when the segment leads nowhere. */
export function resolveChild(parent: StructureNode, segment: Segment, context: StructureContext, defaultDocument: (type: string, id: string) => DocumentNode): ChildResult {
  const call = (child: Child | undefined): ChildResult => (typeof child === 'function' ? child(segment.id, context) : child)
  const linked = segment.params.type && context.schema.getDocument(segment.params.type) ? segment.params.type : undefined
  switch (parent.type) {
    case 'list': {
      const item = parent.items.find((i) => i.type === 'listItem' && i.id === segment.id) as ListItemNode | undefined
      const child = call(item?.child)
      return child && !(child instanceof Promise) ? asSingleton(unwrap<StructureNode>(child), defaultDocument) : child
    }
    case 'documentList':
      if (parent.child) return call(parent.child)
      return linked ?? parent.schemaTypes.length === 1 ? defaultDocument(linked ?? parent.schemaTypes[0], segment.id) : undefined
    // References open beside the document that holds them.
    case 'document': return linked ? defaultDocument(linked, segment.id) : undefined
    case 'component': return parent.child ? call(parent.child) : linked ? defaultDocument(linked, segment.id) : undefined
  }
}
/** A document placed in a list by hand exists once. It gets the default views unless it brings its own. */
function asSingleton(node: StructureNode, defaultDocument: (type: string, id: string) => DocumentNode): StructureNode {
  if (node.type !== 'document') return node
  const plain = node.views.length === 1 && node.views[0].type === 'form'
  return { ...node, singleton: true, views: plain ? defaultDocument(node.schemaType, node.documentId).views : node.views }
}
