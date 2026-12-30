'use client'
import { ChevronDownIcon, ChevronRightIcon, CircleAlertIcon, EllipsisIcon, TriangleAlertIcon } from 'lucide-react'
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { getAt, type Path, pathToString, setAt } from '../core/paths.js'
import { type CurrentUser, evaluate, isRequired, type Marker, type SchemaField, type SchemaType } from '../core/schema/index.js'
import type { FieldActionProps } from './config.js'
import { Chain, useStudio } from './context.js'
import { DefaultInput } from './inputs/index.js'
import { Icon, IconButton, Menu, Tabs, Tooltip, useToast } from './ui.js'
import type { Updater } from './use-document.js'

export interface FormContextValue {
  document: Record<string, any>
  edit: (path: Path, update: Updater) => void
  markers: Marker[]
  readOnly: boolean
  user: CurrentUser
  /** Changes when the whole value was replaced, so inputs with their own state start over. */
  version: string
  /** The field to open, scroll to and focus. */
  focus?: { path: Path; nonce: number }
  /** Where a referenced document opens. */
  referenceHref: (type: string, id: string, template?: string, language?: string) => string
}
const FormContext = createContext<FormContextValue | null>(null)
export const FormProvider = FormContext
export function useForm(): FormContextValue {
  const form = useContext(FormContext)
  if (!form) throw new Error('Form inputs must be rendered inside a form')
  return form
}

export const startsWith = (path: Path, prefix: Path) => {
  const a = path.map((s) => JSON.stringify(s))
  return prefix.every((s, i) => JSON.stringify(s) === a[i])
}
export const useMarkers = (path: Path, deep = false) => {
  const { markers } = useForm()
  return markers.filter((m) => startsWith(m.path, path) && (deep || m.path.length === path.length))
}
/** Runs when something at or below a path has to come into view. */
export function useFocusRequest(path: Path, open: (rest: Path) => void) {
  const { focus } = useForm()
  const latest = useRef(open)
  latest.current = open
  const key = JSON.stringify(path)
  useEffect(() => {
    if (focus && startsWith(focus.path, JSON.parse(key))) latest.current(focus.path.slice(JSON.parse(key).length))
  }, [focus, key])
}

/**
 * Edits a copy of a value outside the document and hands it over when done. Used for objects
 * inside rich text, where the editor owns the value.
 */
export function ScopedForm({ basePath, onChange, children }: { basePath: Path; onChange: (update: (current: any) => any) => void; children: ReactNode }) {
  const form = useForm()
  const scoped = useMemo<FormContextValue>(() => ({
    ...form, focus: undefined,
    edit: (path, update) => onChange((current: any) => {
      const local = path.slice(basePath.length)
      return setAt(current, local, typeof update === 'function' ? update(getAt(current, local)) : update)
    }),
  }), [form, basePath, onChange])
  return <FormContext value={scoped}>{children}</FormContext>
}

const ALL = '\0all'
/** All fields of an object type: tabs for groups, boxes for fieldsets. */
export function Fields({ type, value, path }: { type: SchemaType; value: any; path: Path }) {
  const { document, markers, user } = useForm()
  const [group, setGroup] = useState(() => type.groups.find((g) => g.default)?.name ?? ALL)
  useFocusRequest(path, ([name]) => {
    const field = type.fields.find((f) => f.name === name)
    if (field?.groups.length && group !== ALL && !field.groups.includes(group)) setGroup(field.groups[0])
  })
  const visible = type.fields.filter((f) => !evaluate(f.type.hidden, { document, parent: value, value: value?.[f.name], currentUser: user }))
  const inGroup = type.groups.length && group !== ALL ? visible.filter((f) => !f.groups.length || f.groups.includes(group)) : visible

  const rendered: ReactNode[] = []
  const done = new Set<string>()
  for (const field of inGroup) {
    const set = type.fieldsets.find((s) => s.name === field.fieldset)
    if (!set) rendered.push(<Field key={field.name} field={field} parent={value} path={[...path, field.name]} />)
    else if (!done.has(set.name)) {
      done.add(set.name)
      const members = inGroup.filter((f) => f.fieldset === set.name)
      rendered.push(
        <Fieldset
          key={set.name} title={set.title ?? set.name} description={set.description} collapsible={set.options?.collapsible} collapsed={set.options?.collapsed}
          paths={members.map((f) => [...path, f.name])}
        ><div className={set.options?.columns === 2 ? 'grid gap-5 @lg:grid-cols-2' : 'space-y-6'}>{members.map((f) => <Field key={f.name} field={f} parent={value} path={[...path, f.name]} />)}</div></Fieldset>,
      )
    }
  }

  return (
    <div className="space-y-6">
      {type.groups.length > 0 && (
        <Tabs
          label="Field groups" value={group} onChange={setGroup}
          tabs={[{ id: ALL, title: 'All fields' }, ...type.groups.map((g) => {
            const names = visible.filter((f) => f.groups.includes(g.name)).map((f) => f.name)
            const broken = markers.some((m) => m.level === 'error' && names.some((n) => startsWith(m.path, [...path, n])))
            return { id: g.name, title: g.title ?? g.name.replace(/^./, (c) => c.toUpperCase()), badge: broken && <span className="size-1.5 rounded-full bg-danger-solid"><span className="sr-only">has errors</span></span> }
          })]}
        />
      )}
      <div className={type.kind !== 'document' && type.options.columns === 2 ? 'grid gap-5 @lg:grid-cols-2' : 'space-y-8'}>{rendered}</div>
    </div>
  )
}

/** Fields under one heading, indented with a line. */
function Fieldset({ title, description, collapsible, collapsed, paths, actions, children }: {
  title: ReactNode; description?: string; collapsible?: boolean; collapsed?: boolean; paths: Path[]; actions?: ReactNode; children: ReactNode
}) {
  const { markers, focus } = useForm()
  const [open, setOpen] = useState(!collapsible || !collapsed)
  useEffect(() => { if (focus && paths.some((p) => startsWith(focus.path, p))) setOpen(true) }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const errors = markers.filter((m) => m.level === 'error' && paths.some((p) => startsWith(m.path, p)))
  const heading = <>{title}{!open && <MarkerIcon markers={errors} />}</>
  return (
    <fieldset className="min-w-0">
      <div className="group/field mb-3 flex min-h-7 items-center">
        <legend className="contents font-medium">
          {collapsible
            ? <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-1 flex items-center gap-1 rounded-md pr-1 hover:bg-hover"><Icon icon={open ? ChevronDownIcon : ChevronRightIcon} />{heading}</button>
            : <span className="flex items-center gap-1">{heading}</span>}
        </legend>
        {actions}
      </div>
      {description && open && <p className="mb-3 text-muted-foreground">{description}</p>}
      {open && <div className="border-l border-line pl-5">{children}</div>}
    </fieldset>
  )
}

/** Kinds made of several controls get a group label instead of a <label>. */
const COMPOSITE = ['object', 'array', 'image', 'file', 'reference', 'geopoint']
export const fieldId = (path: Path) => `f-${pathToString(path).replace(/[^\w-]/g, '-')}`

function Field({ field, parent, path }: { field: SchemaField; parent: any; path: Path }) {
  const { type } = field
  const { formComponents } = useStudio()
  const root = useRef<HTMLDivElement>(null)
  const id = fieldId(path)
  const markers = useMarkers(path)
  const value = parent?.[field.name]
  const input = <FieldInput type={type} value={value} parent={parent} path={path} id={id} />

  useFocusRequest(path, (rest) => {
    // Something deeper takes over when it can be opened on its own.
    if (rest.length && type.kind === 'object') return
    // Wait for tabs, sections and dialogs above this field to open.
    setTimeout(() => {
      root.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      if (!rest.length || type.kind !== 'array') root.current?.querySelector<HTMLElement>('[data-input] :is(input:not([hidden]), textarea, select, [contenteditable=true], button)')?.focus({ preventScroll: true })
    }, 60)
  })

  let content: ReactNode
  const actions = <FieldActions type={type} value={value} parent={parent} path={path} />
  if (type.kind === 'object') {
    content = <Fieldset title={type.title} description={type.description} collapsible={type.options.collapsible} collapsed={type.options.collapsed} paths={[path]} actions={<><MarkerIcon markers={markers} />{actions}</>}>{input}</Fieldset>
  } else {
    const Label = COMPOSITE.includes(type.kind) || (type.options.list && type.options.layout === 'radio') ? 'div' : 'label'
    content = (
      <div className={type.fields.length ? '' : 'group/field'} role={Label === 'div' ? 'group' : undefined} aria-labelledby={Label === 'div' ? `${id}-label` : undefined}>
        {type.kind !== 'boolean' && (
          <div className="mb-2">
            <div className="group/field flex min-h-7 items-center">
              <Label {...(Label === 'label' && { htmlFor: id })} id={`${id}-label`} className="font-medium">{type.title}{isRequired(type) && <span className="sr-only"> (required)</span>}</Label>
              <MarkerIcon markers={markers} />
              {actions}
            </div>
            {type.description && <p className="mb-1 text-muted-foreground">{type.description}</p>}
          </div>
        )}
        <div data-input>{input}</div>
      </div>
    )
  }
  const custom = type.components?.field
  return <div ref={root} data-field={pathToString(path)}><Chain components={[...(custom ? [custom] : []), ...formComponents.field]} props={{ id, name: field.name, type, value, path, children: input }}>{content}</Chain></div>
}

/** The messages for a field, behind an icon next to its title. */
export function MarkerIcon({ markers }: { markers: Marker[] }) {
  if (!markers.length) return null
  const error = markers.some((m) => m.level === 'error')
  return (
    <Tooltip text={<span className="block space-y-1">{markers.map((m) => <span key={m.message} className="block">{m.message}</span>)}</span>}>
      <span className={`ml-1 ${error ? 'text-danger-solid' : 'text-warn-dot'}`}><Icon icon={error ? CircleAlertIcon : TriangleAlertIcon} /><span className="sr-only">{markers.map((m) => m.message).join('. ')}</span></span>
    </Tooltip>
  )
}

function useReadOnly(type: SchemaType, value: any, parent: any) {
  const form = useForm()
  return form.readOnly || evaluate(type.readOnly, { document: form.document, parent, value, currentUser: form.user })
}

function FieldActions({ type, value, parent, path }: { type: SchemaType; value: any; parent: any; path: Path }) {
  const { fieldActions } = useStudio()
  const { edit, document } = useForm()
  const readOnly = useReadOnly(type, value, parent)
  const toast = useToast()
  const props: FieldActionProps = { document, path, type, value, readOnly, onChange: (next) => edit(path, next) }
  const shown = fieldActions.filter((a) => !a.hidden?.(props))
  if (!shown.length) return null
  return (
    <span className="ml-auto opacity-0 transition-opacity focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 group-hover/field:opacity-100">
      <Menu
        trigger={(p) => <IconButton label="Field actions" icon={EllipsisIcon} {...p} />}
        items={shown.map((a) => ({ label: a.title, icon: a.icon, onSelect: async () => { try { await a.onAction(props) } catch (error) { toast((error as Error).message, 'danger') } } }))}
      />
    </span>
  )
}

/** One input: a custom one from the type, then those of the studio, then the built-in one. */
export function FieldInput({ type, value, parent, path, id }: { type: SchemaType; value: any; parent: any; path: Path; id: string }) {
  const form = useForm()
  const { formComponents } = useStudio()
  const invalid = useMarkers(path).some((m) => m.level === 'error')
  const readOnly = useReadOnly(type, value, parent)
  // An item in a list of plain values stays when emptied; removing it is a separate action.
  const clearable = typeof path.at(-1) === 'string'
  const props = {
    id, type, value, path, readOnly, invalid,
    // Clearing a field removes its key, so "empty" always looks the same in the JSON.
    onChange: (next: unknown) => form.edit(path, clearable && (next === '' || next === null || (Array.isArray(next) && !next.length)) ? undefined : next),
  }
  const custom = type.components?.input
  return <Chain components={[...(custom ? [custom] : []), ...formComponents.input]} props={props}><DefaultInput {...props} renderDefault={() => null} /></Chain>
}
