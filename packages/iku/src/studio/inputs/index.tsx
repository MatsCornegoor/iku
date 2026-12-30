'use client'
import { getAt, isObject } from '../../core/paths.js'
import { slugify } from '../../core/preview.js'
import type { InputProps, ListOption } from '../../core/schema/index.js'
import { Checkbox } from '../../ui/checkbox.js'
import { RadioGroup, RadioGroupItem } from '../../ui/radio-group.js'
import { Switch } from '../../ui/switch.js'
import { Fields, useForm } from '../form.js'
import { Button, Select } from '../ui.js'
import { ArrayInput } from './array.js'
import { DateInput } from './date.js'
import { FileInput } from './file.js'
import { ReferenceInput } from './reference.js'
import { RichTextInput } from './rich-text.js'

const optionsOf = (list: ListOption[]) => list.map((o) => (isObject(o) ? (o as { title: string; value: string | number }) : { title: String(o), value: o as string | number }))

/** Picks the built-in input for a type. */
export function DefaultInput(props: InputProps) {
  const { type } = props
  if ((type.kind === 'string' || type.kind === 'number') && type.options.list) return <SelectInput {...props} />
  switch (type.kind) {
    case 'text': return <textarea {...textProps(props)} rows={type.rows ?? 5} />
    case 'number': return <input {...textProps(props)} type="number" step={type.options.step ?? 'any'} onChange={(e) => props.onChange(e.target.value === '' ? undefined : e.target.valueAsNumber)} />
    case 'boolean': return <BooleanInput {...props} />
    case 'date': return <DateInput {...props} />
    case 'datetime': return <DateInput {...props} withTime />
    case 'url': return <input {...textProps(props)} type="text" inputMode="url" placeholder={type.options.allowRelative ? '/page or https://…' : 'https://…'} />
    case 'email': return <input {...textProps(props)} type="email" />
    case 'slug': return <SlugInput {...props} />
    case 'geopoint': return <GeopointInput {...props} />
    case 'image': case 'file': return <FileInput {...props} />
    case 'reference': return <ReferenceInput {...props} />
    case 'object': return <Fields type={type} value={props.value} path={props.path} />
    case 'array':
      if (type.options.list) return <ChecklistInput {...props} />
      if (type.of.some((m) => m.kind === 'block')) return <RichTextInput {...props} />
      if (type.options.layout === 'tags') return <TagsInput {...props} />
      return <ArrayInput {...props} />
    default: return <input {...textProps(props)} type="text" placeholder={type.options.placeholder} />
  }
}

const textProps = ({ id, value, readOnly, invalid, onChange }: InputProps) => ({
  id, readOnly, value: value ?? '', className: 'control', 'aria-invalid': invalid,
  onChange: (e: { target: { value: string } }) => onChange(e.target.value),
})

function SelectInput({ id, type, value, readOnly, invalid, onChange }: InputProps) {
  const options = optionsOf(type.options.list)
  if (type.options.layout === 'radio') {
    return (
      <RadioGroup value={value ?? null} disabled={readOnly} aria-invalid={invalid} onValueChange={(next) => onChange(next)} className="flex w-auto flex-wrap gap-x-5 gap-y-2">
        {options.map((o) => <label key={o.value} className="flex items-center gap-2"><RadioGroupItem value={o.value} />{o.title}</label>)}
      </RadioGroup>
    )
  }
  return (
    <Select<string | number>
      id={id} value={value ?? ''} disabled={readOnly} aria-invalid={invalid} options={[{ value: '', label: 'None' }, ...options.map((o) => ({ value: o.value, label: o.title }))]}
      onChange={(next) => onChange(next === '' ? undefined : next)}
    />
  )
}

function ChecklistInput({ type, value = [], readOnly, onChange }: InputProps<(string | number)[]>) {
  return (
    <div className="space-y-2">
      {optionsOf(type.options.list).map((o) => (
        <label key={o.value} className="flex items-center gap-2">
          <Checkbox checked={value.includes(o.value)} disabled={readOnly} onCheckedChange={(checked) => onChange(checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />{o.title}
        </label>
      ))}
    </div>
  )
}

function BooleanInput({ id, type, value, readOnly, onChange }: InputProps<boolean>) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-field-line p-3">
      <Switch id={id} className="mt-px" checked={value ?? false} disabled={readOnly} onCheckedChange={(checked) => onChange(checked)} />
      <label htmlFor={id}><span className="font-medium">{type.title}</span>{type.description && <span className="mt-1 block text-muted-foreground">{type.description}</span>}</label>
    </div>
  )
}

function SlugInput(props: InputProps<{ _type: 'slug'; current: string }>) {
  const { document } = useForm()
  const { source, maxLength, slugify: custom } = props.type.options
  const text = typeof source === 'function' ? source(document) : source ? getAt(document, source.split('.')) : undefined
  const change = (current: string | undefined) => props.onChange(current ? { _type: 'slug', current } : undefined)
  return (
    <div className="flex gap-1">
      <input {...textProps({ ...props, value: props.value?.current, onChange: change })} type="text" spellCheck={false} />
      {source && <Button large disabled={props.readOnly || !text} onClick={() => change(custom ? custom(String(text)) : slugify(String(text), maxLength))}>Generate</Button>}
    </div>
  )
}

function GeopointInput({ id, value, readOnly, invalid, onChange }: InputProps<{ _type: 'geopoint'; lat?: number; lng?: number; alt?: number }>) {
  const set = (key: 'lat' | 'lng' | 'alt', text: string) => {
    const { [key]: _old, ...rest } = value ?? { _type: 'geopoint' as const }
    const next = { ...rest, ...(text !== '' && { [key]: Number(text) }) }
    onChange(['lat', 'lng', 'alt'].some((k) => k in next) ? { ...next, _type: 'geopoint' } : undefined)
  }
  return (
    <div className="grid grid-cols-3 gap-3">
      {([['lat', 'Latitude'], ['lng', 'Longitude'], ['alt', 'Altitude']] as const).map(([key, label], i) => (
        <label key={key} className="text-muted-foreground">{label}<input id={i ? undefined : id} type="number" step="any" className="control mt-1" readOnly={readOnly} aria-invalid={invalid} value={value?.[key] ?? ''} onChange={(e) => set(key, e.target.value)} /></label>
      ))}
    </div>
  )
}

function TagsInput({ id, value = [], readOnly, invalid, onChange }: InputProps<string[]>) {
  const add = (input: HTMLInputElement) => {
    const tags = input.value.split(',').map((t) => t.trim()).filter((t) => t && !value.includes(t))
    if (tags.length) onChange([...value, ...tags])
    input.value = ''
  }
  return (
    <div className="control flex! flex-wrap items-center gap-1" aria-invalid={invalid}>
      {value.map((tag, i) => (
        <span key={tag} className="flex h-[21px] items-center rounded-md bg-pressed pl-2 text-sm">
          {tag}
          {!readOnly && <button type="button" aria-label={`Remove ${tag}`} className="px-1.5 text-muted-foreground hover:text-ink" onClick={() => onChange(value.filter((_, x) => x !== i))}>×</button>}
        </span>
      ))}
      <input
        id={id} aria-label="Add a tag" disabled={readOnly} placeholder={value.length ? '' : 'Type a tag and press Enter'} className="min-w-32 flex-1 bg-transparent outline-none"
        onBlur={(e) => add(e.currentTarget)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(e.currentTarget) }
          if (e.key === 'Backspace' && !e.currentTarget.value && value.length) onChange(value.slice(0, -1))
        }}
      />
    </div>
  )
}
