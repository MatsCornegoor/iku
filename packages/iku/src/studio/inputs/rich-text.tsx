'use client'
import {
  defineAnnotation, defineBlockObject, defineDecorator, defineInlineObject, defineSchema, defineTextBlock, type EditorSelection, EditorProvider,
  PortableTextEditable, type RegistrableNode, useEditor, useEditorSelector,
} from '@portabletext/editor'
import { EventListenerPlugin, NodePlugin } from '@portabletext/editor/plugins'
import * as selectors from '@portabletext/editor/selectors'
import { BoldIcon, ChevronDownIcon, CodeIcon, ItalicIcon, LinkIcon, ListIcon, ListOrderedIcon, Maximize2Icon, Minimize2Icon, PencilIcon, PlusIcon, StrikethroughIcon, Trash2Icon, UnderlineIcon } from 'lucide-react'
import { createContext, type JSX, use, useCallback, useMemo, useState } from 'react'
import { type Path, randomKey } from '../../core/paths.js'
import { type InputProps, initialValueOf, isEmptyValue, type SchemaType } from '../../core/schema/index.js'
import { FieldInput, Fields, ScopedForm, useForm } from '../form.js'
import { Button, Dialog, Icon, IconButton, type IconType, Menu } from '../ui.js'
import { ItemPreview } from './array.js'

/** What the object dialog is editing. Annotations are only added once the dialog is confirmed. */
type Editing =
  | { kind: 'block' | 'inline' | 'annotation'; type: SchemaType; value: any; at: any[] }
  | { kind: 'new annotation'; type: SchemaType; value: any; selection: EditorSelection }

const OpenContext = createContext<(editing: Editing) => void>(() => {})
const FIELD_KIND: Partial<Record<SchemaType['kind'], 'string' | 'number' | 'boolean' | 'array'>> = { number: 'number', boolean: 'boolean', array: 'array', string: 'string', text: 'string', url: 'string', email: 'string', date: 'string', datetime: 'string', }

const fieldsOf = (type: SchemaType) => [
  ...(type.kind === 'image' || type.kind === 'file' ? [{ name: 'asset', type: 'object' as const }, { name: 'hotspot', type: 'object' as const }, { name: 'crop', type: 'object' as const }] : []),
  ...(type.kind === 'reference' ? [{ name: '_ref', type: 'string' as const }, { name: '_weak', type: 'boolean' as const }] : []),
  ...type.fields.map((f) => ({ name: f.name, type: FIELD_KIND[f.type.kind] ?? ('object' as const) })),
]
const TAGS: Record<string, keyof JSX.IntrinsicElements> = { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', blockquote: 'blockquote' }
const MARKS: Record<string, keyof JSX.IntrinsicElements> = { strong: 'strong', em: 'em', underline: 'u', code: 'code', 'strike-through': 's' }

function buildNodes(block: SchemaType, objects: SchemaType[]): RegistrableNode[] {
  return [
    defineTextBlock({
      type: 'block',
      render: ({ attributes, children, node }) => {
        const { style = 'normal', listItem, level = 1 } = node as { style?: string; listItem?: string; level?: number }
        const Tag = (TAGS[style] ?? 'div') as 'div'
        if (!listItem) return <Tag {...attributes}>{children}</Tag>
        return <Tag {...attributes} data-list={listItem} style={{ marginLeft: `${level * 1.5}em`, display: 'list-item', listStyleType: listItem === 'number' ? 'decimal' : 'disc', marginTop: '0.25em' }}>{children}</Tag>
      },
    }),
    ...block.decorators.map((d) => defineDecorator({ type: d.value, render: ({ children }) => { const Tag = (MARKS[d.value] ?? 'span') as 'span'; return <Tag>{children}</Tag> } })),
    ...block.annotations.map((a) => defineAnnotation({ type: a.name, render: ({ children, annotation }) => <span className="text-link underline underline-offset-2" title={String((annotation as { href?: string }).href ?? a.title)}>{children}</span> })),
    ...objects.map((type) => defineBlockObject({
      type: type.name as string,
      render: ({ attributes, children, node, path, selected }) => (
        <div {...attributes} className={`my-3 rounded-md border bg-bg text-sm leading-5 ${selected ? 'border-brand' : 'border-line'}`}>{children}<ObjectCard type={type} node={node} path={path} kind="block" /></div>
      ),
    }) as RegistrableNode),
    ...block.of.map((type) => defineInlineObject({
      type: type.name as string,
      render: ({ attributes, children, node, path, selected }) => (
        <span {...attributes} className={`mx-0.5 inline-block rounded-md border bg-hover px-1 align-baseline ${selected ? 'border-brand' : 'border-line'}`}>{children}<ObjectCard type={type} node={node} path={path} kind="inline" /></span>
      ),
    }) as RegistrableNode),
  ]
}

function ObjectCard({ type, node, path, kind }: { type: SchemaType; node: any; path: any[]; kind: 'block' | 'inline' }) {
  const open = use(OpenContext)
  const editor = useEditor()
  const { readOnly } = useForm()
  const edit = () => open({ kind, type, value: node, at: path })
  if (kind === 'inline') return <button type="button" contentEditable={false} disabled={readOnly} onClick={edit} className="inline-flex items-center gap-1 text-sm">{type.icon && <Icon icon={type.icon} className="size-4" />}{type.title}</button>
  return (
    <div contentEditable={false} className="flex select-none items-center gap-2 p-1">
      <ItemPreview member={type} item={node} />
      {!readOnly && (
        <span className="flex">
          <IconButton label={`Edit ${type.title.toLowerCase()}`} icon={PencilIcon} onClick={edit} />
          <IconButton label={`Remove ${type.title.toLowerCase()}`} icon={Trash2Icon} tone="critical" onClick={() => editor.send({ type: 'delete.block', at: path })} />
        </span>
      )}
    </div>
  )
}

/** Portable Text editor for arrays that contain `block`. Other members become objects between paragraphs. */
export function RichTextInput({ id, type, value, path, readOnly, invalid }: InputProps<any[]>) {
  const { version, edit } = useForm()
  const setup = useMemo(() => {
    const block = type.of.find((m) => m.kind === 'block')!
    const objects = type.of.filter((m) => m !== block)
    return {
      block, objects, nodes: buildNodes(block, objects),
      schema: defineSchema({
        styles: block.styles.map((s) => ({ name: s.value, title: s.title })),
        lists: block.lists.map((l) => ({ name: l.value, title: l.title })),
        decorators: block.decorators.map((d) => ({ name: d.value, title: d.title })),
        annotations: block.annotations.map((a) => ({ name: a.name, fields: fieldsOf(a) })),
        blockObjects: objects.map((o) => ({ name: o.name, fields: fieldsOf(o) })),
        inlineObjects: block.of.map((o) => ({ name: o.name, fields: fieldsOf(o) })),
      }),
    }
  }, [type])
  const [editing, setEditing] = useState<Editing | null>(null)
  const [full, setFull] = useState(false)

  // Keyed on the form version: after a discard or reload the editor starts again from the new value.
  return (
    <EditorProvider key={version} initialConfig={{ schemaDefinition: setup.schema, initialValue: value, readOnly, keyGenerator: randomKey }}>
      <EventListenerPlugin
        on={(event) => {
          if (event.type !== 'mutation') return
          const blank = !event.value?.length || (event.value.length === 1 && event.value[0]._type === 'block' && !(event.value[0] as any).listItem && (event.value[0] as any).children?.every((c: any) => c._type === 'span' && !c.text))
          edit(path, blank ? undefined : event.value)
        }}
      />
      <NodePlugin nodes={setup.nodes} />
      <OpenContext value={setEditing}>
        <div
          onKeyDown={(e) => { if (full && e.key === 'Escape') { e.stopPropagation(); setFull(false) } }}
          className={full ? 'absolute inset-0 z-20 flex flex-col bg-bg' : `rounded-md border ${invalid ? 'border-danger-line bg-danger-tint' : 'border-field-line focus-within:border-brand'}`}
        >
          <Toolbar block={setup.block} objects={setup.objects} readOnly={readOnly} full={full} onFull={() => setFull(!full)} />
          <PortableTextEditable id={id} aria-label={type.title} className={`prose-lake overflow-y-auto text-[15px] leading-[26px] outline-none ${full ? 'mx-auto w-full max-w-[720px] flex-1 px-8 py-8' : 'max-h-[60dvh] min-h-[11rem] px-5 py-4'}`} />
        </div>
        {editing && <ObjectDialog key={editing.value?._key ?? 'new'} editing={editing} path={path} onClose={() => setEditing(null)} />}
      </OpenContext>
    </EditorProvider>
  )
}

/** Keeps the text selection while clicking in the toolbar. */
const keepSelection = (e: { preventDefault: () => void }) => e.preventDefault()
const FACE: Record<string, IconType> = { strong: BoldIcon, em: ItalicIcon, underline: UnderlineIcon, code: CodeIcon, 'strike-through': StrikethroughIcon, bullet: ListIcon, number: ListOrderedIcon, link: LinkIcon }
function ToolButton({ label, name, icon, active, disabled, onClick }: { label: string; name: string; icon?: IconType; active?: boolean; disabled?: boolean; onClick: () => void }) {
  const face = icon ?? FACE[name]
  return face
    ? <IconButton label={label} icon={face} aria-pressed={active} disabled={disabled} onMouseDown={keepSelection} onClick={onClick} />
    : <Button mode="bleed" aria-label={label} aria-pressed={active} disabled={disabled} onMouseDown={keepSelection} onClick={onClick}>{label}</Button>
}

function Toolbar({ block, objects, readOnly, full, onFull }: { block: SchemaType; objects: SchemaType[]; readOnly: boolean; full: boolean; onFull: () => void }) {
  const editor = useEditor()
  const open = use(OpenContext)
  const style = useEditorSelector(editor, selectors.getActiveStyle)
  const list = useEditorSelector(editor, selectors.getActiveListItem)
  const expanded = useEditorSelector(editor, selectors.isSelectionExpanded)
  const decorators = useEditorSelector(editor, (s) => block.decorators.filter((d) => selectors.isActiveDecorator(d.value)(s)).map((d) => d.value).join())
  const annotations = useEditorSelector(editor, selectors.getActiveAnnotations)

  const insert = (type: SchemaType, inline: boolean) => {
    const value = { ...initialValueOf(type), _type: type.name, _key: randomKey() }
    editor.send({ type: 'focus' })
    if (inline) {
      const { _type, _key, ...props } = value
      editor.send({ type: 'insert.inline object', inlineObject: { name: type.name, value: props } })
    } else {
      editor.send({ type: 'insert.block', block: value, placement: 'auto', select: 'start' })
      open({ kind: 'block', type, value, at: [{ _key: value._key }] })
    }
  }
  const annotate = (type: SchemaType) => {
    const active = annotations.find((a) => a._type === type.name)
    const snapshot = editor.getSnapshot()
    if (active) {
      const holder = selectors.getSelectedTextBlocks(snapshot).find((b) => b.node.markDefs?.some((m) => m._key === active._key))
      if (holder) open({ kind: 'annotation', type, value: active, at: [...holder.path, 'markDefs', { _key: active._key }] })
    } else open({ kind: 'new annotation', type, value: { ...initialValueOf(type), _type: type.name }, selection: snapshot.context.selection })
  }

  return (
    <div role="toolbar" aria-label="Formatting" className="flex shrink-0 items-start gap-1 border-b border-line p-1">
      {!readOnly && (
        <div className="flex flex-1 flex-wrap items-center gap-0.5">
          <Menu
            side="bottom-start" items={block.styles.map((s) => ({ label: s.title, selected: s.value === style, onSelect: () => { editor.send({ type: 'style.toggle', style: s.value }); editor.send({ type: 'focus' }) } }))}
            trigger={(p) => <Button mode="bleed" {...p} aria-label="Paragraph style" onMouseDown={(e) => { keepSelection(e); p.onMouseDown?.(e) }} iconRight={ChevronDownIcon} className="min-w-24 justify-between!">{block.styles.find((s) => s.value === style)?.title ?? 'No style'}</Button>}
          />
          <Separator />
          {block.decorators.map((d) => <ToolButton key={d.value} name={d.value} label={d.title} active={decorators.split(',').includes(d.value)} onClick={() => { editor.send({ type: 'decorator.toggle', decorator: d.value }); editor.send({ type: 'focus' }) }} />)}
          {block.annotations.map((a) => {
            const active = annotations.some((x) => x._type === a.name)
            return <ToolButton key={a.name} name={a.name} icon={a.icon} label={active ? `Edit ${a.title.toLowerCase()}` : a.title} active={active} disabled={!active && !expanded} onClick={() => annotate(a)} />
          })}
          {block.lists.length > 0 && <Separator />}
          {block.lists.map((l) => <ToolButton key={l.value} name={l.value} label={l.title} active={list === l.value} onClick={() => { editor.send({ type: 'list item.toggle', listItem: l.value }); editor.send({ type: 'focus' }) }} />)}
          {objects.length + block.of.length > 0 && <>
            <Separator />
            <Menu
              side="bottom-start" trigger={(p) => <Button mode="bleed" {...p} onMouseDown={(e) => { keepSelection(e); p.onMouseDown?.(e) }} icon={PlusIcon}>Insert</Button>}
              items={[...objects.map((o) => ({ label: o.title, icon: o.icon, onSelect: () => insert(o, false) })), ...block.of.map((o) => ({ label: `${o.title} (in text)`, icon: o.icon, onSelect: () => insert(o, true) }))]}
            />
          </>}
        </div>
      )}
      <span className="ml-auto"><IconButton label={full ? 'Leave full screen' : 'Full screen'} icon={full ? Minimize2Icon : Maximize2Icon} onMouseDown={keepSelection} onClick={onFull} /></span>
    </div>
  )
}
const Separator = () => <span aria-hidden className="mx-1 h-4 w-px bg-line" />

function ObjectDialog({ editing, path, onClose }: { editing: Editing; path: Path; onClose: () => void }) {
  const editor = useEditor()
  const { type } = editing
  const [value, setValue] = useState<any>(editing.value)
  const basePath = useMemo<Path>(() => [...path, { _key: editing.value._key ?? 'new' }], [path, editing])
  // Clearing an image or reference inside rich text empties it but keeps the object itself.
  const change = useCallback((update: (v: any) => any) => setValue((v: any) => update(v) ?? { _type: v._type, _key: v._key }), [])

  const save = () => {
    const { _type, _key, ...props } = value
    if (editing.kind === 'new annotation') {
      if (!isEmptyValue(props)) editor.send({ type: 'annotation.add', annotation: { name: type.name, value: props }, at: editing.selection ?? undefined })
    } else {
      const removed = Object.keys(editing.value).filter((k) => !(k in value))
      if (editing.kind === 'annotation') editor.send({ type: 'annotation.set', at: editing.at, props: { ...props, ...Object.fromEntries(removed.map((k) => [k, undefined])) } })
      else {
        const [set, unset] = editing.kind === 'block' ? (['block.set', 'block.unset'] as const) : (['child.set', 'child.unset'] as const)
        editor.send({ type: set, at: editing.at, props })
        if (removed.length) editor.send({ type: unset, at: editing.at, props: removed })
      }
    }
    onClose()
  }

  return (
    <Dialog
      title={`Edit ${type.title}`} onClose={onClose}
      footer={<>
        {editing.kind === 'annotation' && <Button mode="bleed" tone="critical" className="mr-auto" onClick={() => { editor.send({ type: 'annotation.remove', annotation: { name: type.name } }); onClose() }}>Remove</Button>}
        <Button mode="bleed" onClick={onClose}>Cancel</Button>
        <Button mode="default" onClick={save}>Done</Button>
      </>}
    >
      <ScopedForm basePath={basePath} onChange={change}>
        {type.kind === 'object' ? <Fields type={type} value={value} path={basePath} /> : <FieldInput type={type} value={value} parent={undefined} path={basePath} id="object-value" />}
      </ScopedForm>
    </Dialog>
  )
}
